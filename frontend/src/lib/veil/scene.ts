import { blurLevels, gaussian, paintCover, thawAt, type BlurLevels } from "./blur";
import { DustField } from "./dust";
import { detectFaces, getCachedFaces, type NormalizedFace } from "./faces";

// The ring of light and the last specks fade over the finished picture.
const AFTERGLOW = 0.31;
const FEATHER = 80;
const MAX_LOW_EDGE = 160;
// Trying out two looks: "dust" is graded blur with dust, "mosaic" is large pixels and no dust.
const COVER_STYLE = "mosaic" as "dust" | "mosaic";
// Coarse fallback mosaic grid: fully conceals faces before detection completes or when no faces are found.
const MOSAIC_SHORT_CELLS = 11;
const MOSAIC_MAX_CELLS = 18;
const MOSAIC_MIN_CELLS = 8;
// Body-silhouette mosaic grid used once face regions are locked down with heavy coarse blocks.
const MOSAIC_BODY_SHORT_CELLS = 24;
const MOSAIC_BODY_MAX_CELLS = 38;
// Max blocks across a detected face so eyes/nose/mouth stay unreadable regardless of close-up vs full-body framing.
const FACE_MAX_BLOCKS = 3.2;
// Subsamples per mosaic block for true area-averaged block colors without point-sampling artifacts.
const MOSAIC_OVERSAMPLE = 8;
// Resolution of the offscreen canvas passed to BlazeFace (fast and accurate).
const DETECT_MAX_EDGE = 384;
// How much of a blurred copy lies over the pixels: 0 is crisp hard blocks, 1 is only blur.
const MOSAIC_BLUR = 0.0;
// Radius of that blur, in blocks.
const MOSAIC_BLUR_RADIUS = 1.2;
// Fully opaque cover so sharp facial details never bleed through the mosaic.
const COVER_OPACITY = 1;
// A browser can report a loaded video before it has a frame to copy, which reads back as black.
const BLANK_LEVEL = 8;
const RETRY_MS = [120, 300, 700, 1500, 3000];

type Media = HTMLImageElement | HTMLVideoElement;

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Seconds a reveal takes: 0.7 from the middle, up to 1.2 when the tap is in a corner. */
export function revealSeconds(width: number, height: number, x: number, y: number): number {
  const diagonal = Math.hypot(width, height);
  if (!diagonal) return 0.7;
  const farthest = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  return 0.7 + 0.5 * Math.min(1, Math.max(0, (farthest / diagonal - 0.5) * 2));
}

/** Where the picture sits in its element, so letterbox bars stay uncovered. */
export function pictureBox(box: Box, naturalWidth: number, naturalHeight: number, fit: string): Box {
  if (fit !== "contain" || !naturalWidth || !naturalHeight) return box;
  const scale = Math.min(box.width / naturalWidth, box.height / naturalHeight);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height };
}

export function isBlank(rgba: Uint8ClampedArray): boolean {
  return rgba.every((value, i) => i % 4 === 3 || value <= BLANK_LEVEL);
}

/** Computes a square-cell mosaic grid coarse enough to conceal facial features across all aspect ratios. */
export function mosaicGrid(
  width: number,
  height: number,
  shortCells = MOSAIC_SHORT_CELLS,
  maxCells = MOSAIC_MAX_CELLS,
): { cols: number; rows: number } {
  if (width <= 0 || height <= 0) return { cols: shortCells, rows: shortCells };
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const cell = Math.max(short / shortCells, long / maxCells);
  const cols = Math.min(maxCells, Math.max(MOSAIC_MIN_CELLS, Math.round(width / cell)));
  const rows = Math.min(maxCells, Math.max(MOSAIC_MIN_CELLS, Math.round(height / cell)));
  return { cols, rows };
}

/** Medium square-cell grid that keeps body silhouettes readable once faces are heavily pixelated. */
export function bodyMosaicGrid(width: number, height: number): { cols: number; rows: number } {
  return mosaicGrid(width, height, MOSAIC_BODY_SHORT_CELLS, MOSAIC_BODY_MAX_CELLS);
}

/**
 * Merges mosaic cells inside each detected face box into chunky super-blocks so faces stay
 * completely unreadable while surrounding body silhouettes keep medium mosaic resolution.
 */
export function coarsenFaceRegions(
  rgb: Float32Array,
  cols: number,
  rows: number,
  faces: readonly NormalizedFace[],
): void {
  for (const face of faces) {
    const x0 = Math.max(0, Math.floor(face.x * cols));
    const y0 = Math.max(0, Math.floor(face.y * rows));
    const x1 = Math.min(cols, Math.ceil((face.x + face.width) * cols));
    const y1 = Math.min(rows, Math.ceil((face.y + face.height) * rows));
    const spanX = x1 - x0;
    const spanY = y1 - y0;
    if (spanX <= 0 || spanY <= 0) continue;

    const group = Math.max(2, Math.ceil(Math.max(spanX, spanY) / FACE_MAX_BLOCKS));
    for (let gy = y0; gy < y1; gy += group) {
      const by1 = Math.min(y1, gy + group);
      for (let gx = x0; gx < x1; gx += group) {
        const bx1 = Math.min(x1, gx + group);
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let y = gy; y < by1; y++) {
          for (let x = gx; x < bx1; x++) {
            const p = (y * cols + x) * 3;
            r += rgb[p]!;
            g += rgb[p + 1]!;
            b += rgb[p + 2]!;
            count += 1;
          }
        }
        const mr = r / count;
        const mg = g / count;
        const mb = b / count;
        for (let y = gy; y < by1; y++) {
          for (let x = gx; x < bx1; x++) {
            const p = (y * cols + x) * 3;
            rgb[p] = mr;
            rgb[p + 1] = mg;
            rgb[p + 2] = mb;
          }
        }
      }
    }
  }
}

/** Computes exact area-averaged RGB for each mosaic block from an oversampled RGBA buffer. */
export function boxAverageMosaic(
  rgba: Uint8ClampedArray,
  sampleWidth: number,
  sampleHeight: number,
  cols: number,
  rows: number,
): Float32Array {
  const out = new Float32Array(cols * rows * 3);
  for (let cy = 0; cy < rows; cy++) {
    const y0 = Math.floor((cy * sampleHeight) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * sampleHeight) / rows));
    for (let cx = 0; cx < cols; cx++) {
      const x0 = Math.floor((cx * sampleWidth) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * sampleWidth) / cols));
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * sampleWidth + x) * 4;
          r += rgba[p]!;
          g += rgba[p + 1]!;
          b += rgba[p + 2]!;
          count += 1;
        }
      }
      const o = (cy * cols + cx) * 3;
      out[o] = r / count;
      out[o + 1] = g / count;
      out[o + 2] = b / count;
    }
  }
  return out;
}

function naturalSize(media: Media): [number, number] {
  if (media instanceof HTMLVideoElement) return media.readyState >= 2 ? [media.videoWidth, media.videoHeight] : [0, 0];
  return media.complete ? [media.naturalWidth, media.naturalHeight] : [0, 0];
}

function grainTile(): HTMLCanvasElement | null {
  const tile = document.createElement("canvas");
  tile.width = tile.height = 128;
  const ctx = tile.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(128, 128);
  for (let i = 0; i < image.data.length; i += 4) {
    image.data.fill(Math.random() < 0.5 ? 0 : 255, i, i + 3);
    image.data[i + 3] = Math.random() * 10;
  }
  ctx.putImageData(image, 0, 0);
  return tile;
}

interface Options {
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  compact: boolean;
  still: boolean;
  // Whether the canvas hides the picture by itself; while it does not, the caller must keep its own blur on.
  onCover: (covered: boolean) => void;
}

export type WipeDirection = "ltr" | "rtl";

export interface VeilScene {
  /** Starts the reveal at a point in the viewport, or from the middle, and returns how many seconds it takes. */
  reveal(clientX?: number, clientY?: number): number;
  /** Sets a horizontal reveal wipe in [0, 1] from the left ("ltr") or right ("rtl"). */
  setWipe(progress: number, direction?: WipeDirection): void;
  destroy(): void;
}

export function createVeilScene({ container, canvas, compact, still, onCover }: Options): VeilScene | null {
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext("2d");
  } catch {
    return null;
  }
  if (!context) return null;
  const ctx = context;
  const low = document.createElement("canvas");
  const sample = document.createElement("canvas");
  const detectCanvas = document.createElement("canvas");
  const baked = document.createElement("canvas");
  const grain = grainTile();

  let box: Box = { left: 0, top: 0, width: 0, height: 0 };
  let dpr = 1;
  let levels: BlurLevels | null = null;
  let softLevels: BlurLevels | null = null;
  let dust: DustField | null = null;
  let start: { x: number; y: number; at: number; duration: number } | null = null;
  let wipe = 0;
  let wipeDir: WipeDirection = "ltr";
  let frameId = 0;
  let last = 0;
  let visible = true;
  let retries = 0;
  let retryId = 0;
  let captureSeq = 0;
  let destroyed = false;

  // Ancestors can be scaled (the viewer's open animation), so sizes are taken back to layout pixels.
  const layoutScale = (rect: DOMRect) => (container.offsetWidth ? rect.width / container.offsetWidth : 1) || 1;

  function bake(thaw: (x: number, y: number) => number) {
    const lowCtx = low.getContext("2d");
    const bakedCtx = baked.getContext("2d");
    if (!levels || !lowCtx || !bakedCtx) return;
    const image = lowCtx.createImageData(low.width, low.height);
    const paintLow = (source: BlurLevels) => {
      paintCover(source, image.data, thaw);
      lowCtx.putImageData(image, 0, 0);
    };
    paintLow(levels);
    bakedCtx.globalCompositeOperation = "source-over";
    bakedCtx.clearRect(0, 0, baked.width, baked.height);
    bakedCtx.imageSmoothingEnabled = COVER_STYLE !== "mosaic";
    bakedCtx.imageSmoothingQuality = "high";
    bakedCtx.drawImage(low, 0, 0, baked.width, baked.height);
    if (softLevels) {
      paintLow(softLevels);
      bakedCtx.imageSmoothingEnabled = true;
      bakedCtx.globalAlpha = MOSAIC_BLUR;
      bakedCtx.drawImage(low, 0, 0, baked.width, baked.height);
      bakedCtx.globalAlpha = 1;
    }
    const pattern = grain && bakedCtx.createPattern(grain, "repeat");
    if (pattern) {
      bakedCtx.globalCompositeOperation = "source-atop";
      bakedCtx.fillStyle = pattern;
      bakedCtx.fillRect(0, 0, baked.width, baked.height);
    }
  }

  function buildMosaicFromSample(
    pixels: Uint8ClampedArray,
    sampleWidth: number,
    sampleHeight: number,
    cols: number,
    rows: number,
    faces: readonly NormalizedFace[] | null,
  ) {
    low.width = cols;
    low.height = rows;
    const rgb = boxAverageMosaic(pixels, sampleWidth, sampleHeight, cols, rows);
    if (faces && faces.length > 0) {
      coarsenFaceRegions(rgb, cols, rows, faces);
    }
    levels = { width: cols, height: rows, half: rgb, light: rgb, heavy: rgb };
    softLevels =
      MOSAIC_BLUR > 0
        ? (() => {
            const soft = gaussian(rgb, cols, rows, MOSAIC_BLUR_RADIUS);
            return { width: cols, height: rows, half: soft, light: soft, heavy: soft };
          })()
        : null;
    bake(() => 0);
  }

  function mediaCacheKey(media: Media, fit: string): string | undefined {
    const src = media.currentSrc || media.getAttribute("src") || "";
    if (!src) return undefined;
    // Include aspect ratio when fit=cover because the visible crop changes with container aspect.
    const aspect = fit === "cover" ? `@${(box.width / Math.max(1, box.height)).toFixed(2)}` : "";
    return `${src}${aspect}`;
  }

  function capture(media: Media, naturalWidth: number, naturalHeight: number, fit: string) {
    const mosaic = COVER_STYLE === "mosaic";
    let cropWidth = naturalWidth;
    let cropHeight = naturalHeight;
    if (fit === "cover") {
      const cover = Math.max(box.width / naturalWidth, box.height / naturalHeight);
      cropWidth = box.width / cover;
      cropHeight = box.height / cover;
    }

    if (mosaic) {
      const seq = ++captureSeq;
      const cropX = (naturalWidth - cropWidth) / 2;
      const cropY = (naturalHeight - cropHeight) / 2;
      const cacheKey = mediaCacheKey(media, fit);
      const cachedFaces = getCachedFaces(cacheKey);
      const body = bodyMosaicGrid(box.width, box.height);
      const coarse = mosaicGrid(box.width, box.height);

      // Oversample enough for body-resolution mosaic so we can upgrade without resampling the media.
      sample.width = body.cols * MOSAIC_OVERSAMPLE;
      sample.height = body.rows * MOSAIC_OVERSAMPLE;
      const sampleCtx = sample.getContext("2d", { willReadFrequently: true });
      if (!sampleCtx) return;
      sampleCtx.imageSmoothingEnabled = true;
      sampleCtx.imageSmoothingQuality = "high";
      sampleCtx.drawImage(media, cropX, cropY, cropWidth, cropHeight, 0, 0, sample.width, sample.height);
      const pixels = sampleCtx.getImageData(0, 0, sample.width, sample.height).data;
      if (media instanceof HTMLVideoElement && isBlank(pixels)) {
        retry(media);
        return;
      }

      if (!compact && cachedFaces && cachedFaces.length > 0) {
        buildMosaicFromSample(pixels, sample.width, sample.height, body.cols, body.rows, cachedFaces);
        return;
      }

      // Render safe full-image coarse mosaic immediately (zero face flash while detector runs).
      buildMosaicFromSample(pixels, sample.width, sample.height, coarse.cols, coarse.rows, null);
      if (compact || cachedFaces !== null) return;

      // Run client-side face detection on a crisp cropped copy; once faces are found, relax body to silhouette mosaic.
      const detectScale = Math.min(1, DETECT_MAX_EDGE / Math.max(cropWidth, cropHeight));
      detectCanvas.width = Math.max(16, Math.round(cropWidth * detectScale));
      detectCanvas.height = Math.max(16, Math.round(cropHeight * detectScale));
      const detectCtx = detectCanvas.getContext("2d");
      if (!detectCtx) return;
      detectCtx.imageSmoothingEnabled = true;
      detectCtx.imageSmoothingQuality = "high";
      detectCtx.drawImage(media, cropX, cropY, cropWidth, cropHeight, 0, 0, detectCanvas.width, detectCanvas.height);

      const sampleW = sample.width;
      const sampleH = sample.height;
      void detectFaces(detectCanvas, cacheKey).then((faces) => {
        if (destroyed || start || seq !== captureSeq || !faces || faces.length === 0) return;
        buildMosaicFromSample(pixels, sampleW, sampleH, body.cols, body.rows, faces);
        draw(0, performance.now() / 1000);
      });
      return;
    }

    const scale = Math.min(1 / 4, MAX_LOW_EDGE / Math.max(box.width, box.height));
    low.width = Math.max(16, Math.round(box.width * scale));
    low.height = Math.max(16, Math.round(box.height * scale));
    const lowCtx = low.getContext("2d", { willReadFrequently: true });
    if (!lowCtx) return;
    lowCtx.imageSmoothingQuality = "high";
    lowCtx.drawImage(media, (naturalWidth - cropWidth) / 2, (naturalHeight - cropHeight) / 2, cropWidth, cropHeight, 0, 0, low.width, low.height);
    const pixels = lowCtx.getImageData(0, 0, low.width, low.height).data;
    if (media instanceof HTMLVideoElement && isBlank(pixels)) {
      retry(media);
      return;
    }
    levels = blurLevels(pixels, low.width, low.height);
    softLevels = null;
    bake(() => 0);
  }

  function retry(video: HTMLVideoElement) {
    const wait = RETRY_MS[retries];
    if (wait === undefined) return;
    // Seeking makes the browser decode a frame that `preload="metadata"` may have left out.
    if (retries === 0 && video.paused && video.currentTime === 0) video.currentTime = 0.01;
    retries += 1;
    clearTimeout(retryId);
    retryId = window.setTimeout(measure, wait);
  }

  function measure() {
    if (start) return;
    const outer = container.getBoundingClientRect();
    const scale = layoutScale(outer);
    const media = container.querySelector<Media>("video, img");
    const [naturalWidth, naturalHeight] = media ? naturalSize(media) : [0, 0];
    const fit = media ? getComputedStyle(media).objectFit || "fill" : "fill";
    // A video letterboxes unless told otherwise.
    const effectiveFit = fit === "fill" && media instanceof HTMLVideoElement ? "contain" : fit;
    let next: Box = { left: 0, top: 0, width: outer.width / scale, height: outer.height / scale };
    if (media && naturalWidth) {
      const rect = media.getBoundingClientRect();
      next = pictureBox(
        {
          left: (rect.left - outer.left) / scale + media.clientLeft,
          top: (rect.top - outer.top) / scale + media.clientTop,
          width: media.clientWidth,
          height: media.clientHeight,
        },
        naturalWidth,
        naturalHeight,
        effectiveFit,
      );
    }
    if (next.width < 1 || next.height < 1) return;
    const resized = Math.abs(next.width - box.width) > 0.5 || Math.abs(next.height - box.height) > 0.5;
    box = next;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (resized || !dust) {
      canvas.width = baked.width = Math.round(box.width * dpr);
      canvas.height = baked.height = Math.round(box.height * dpr);
      dust = still || COVER_STYLE === "mosaic" ? null : new DustField(box.width, box.height, compact);
    }
    Object.assign(canvas.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    levels = null;
    if (media && naturalWidth) {
      try {
        capture(media, naturalWidth, naturalHeight, effectiveFit);
      } catch {
        // An unreadable picture keeps the caller's plain blur, with the dust on top.
        levels = null;
      }
    }
    draw(0, last / 1000);
    onCover(levels !== null);
  }

  function draw(dt: number, clock: number) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let reveal = null;
    if (start) {
      const { x, y, duration } = start;
      const elapsed = (performance.now() - start.at) / 1000;
      const feather = FEATHER * Math.min(1.8, Math.max(0.45, box.width / 495));
      const farthest = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
      // One value drives the thaw and the dust; the 10% overshoot lets the corners finish clean.
      const progress = Math.min(1, elapsed / (duration - 0.05));
      const front = (1 - (1 - progress) ** 2) * (farthest * 1.1 + feather);
      if (progress < 1) bake((nx, ny) => thawAt(Math.hypot(nx * box.width - x, ny * box.height - y), front, feather));
      else levels = null;
      reveal = { x, y, elapsed, duration, front };
    }
    if (levels && (start || wipe < 1)) {
      ctx.globalAlpha = COVER_OPACITY;
      ctx.drawImage(baked, 0, 0, baked.width, baked.height);
      ctx.globalAlpha = 1;

      if (wipe > 0 && !start) {
        const splitX = (wipeDir === "ltr" ? wipe : 1 - wipe) * baked.width;
        const feather = Math.min(8 * dpr, splitX, baked.width - splitX);
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        if (wipeDir === "ltr") {
          if (splitX - feather > 0) {
            ctx.fillStyle = "#000";
            ctx.fillRect(0, 0, splitX - feather, baked.height);
          }
          if (feather > 0) {
            const grad = ctx.createLinearGradient(splitX - feather, 0, splitX + feather, 0);
            grad.addColorStop(0, "rgba(0,0,0,1)");
            grad.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = grad;
            ctx.fillRect(splitX - feather, 0, feather * 2, baked.height);
          }
        } else {
          if (splitX + feather < baked.width) {
            ctx.fillStyle = "#000";
            ctx.fillRect(splitX + feather, 0, baked.width - (splitX + feather), baked.height);
          }
          if (feather > 0) {
            const grad = ctx.createLinearGradient(splitX - feather, 0, splitX + feather, 0);
            grad.addColorStop(0, "rgba(0,0,0,0)");
            grad.addColorStop(1, "rgba(0,0,0,1)");
            ctx.fillStyle = grad;
            ctx.fillRect(splitX - feather, 0, feather * 2, baked.height);
          }
        }
        ctx.restore();

        // Subtle luminous curtain edge aligned pixel-for-pixel with the picture box.
        const edgeAlpha = Math.min(1, Math.min(wipe, 1 - wipe) * 20);
        if (edgeAlpha > 0.01) {
          ctx.save();
          ctx.globalAlpha = edgeAlpha;
          ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
          ctx.shadowBlur = 6 * dpr;
          ctx.fillStyle = "rgba(255, 252, 245, 0.92)";
          const lineW = Math.max(1.5, 1.5 * dpr);
          ctx.fillRect(splitX - lineW / 2, 0, lineW, baked.height);
          ctx.restore();
        }
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (dust) {
      if (wipe > 0 && !start) {
        ctx.save();
        ctx.beginPath();
        if (wipeDir === "ltr") {
          ctx.rect(wipe * box.width, 0, box.width * (1 - wipe), box.height);
        } else {
          ctx.rect(0, 0, box.width * (1 - wipe), box.height);
        }
        ctx.clip();
        dust.draw(ctx, dt, clock, reveal);
        ctx.restore();
      } else {
        dust.draw(ctx, dt, clock, reveal);
      }
    }
  }

  function loop(now: number) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    draw(dt, now / 1000);
    frameId = requestAnimationFrame(loop);
  }

  function resume() {
    cancelAnimationFrame(frameId);
    if (still || !visible) return;
    last = performance.now();
    frameId = requestAnimationFrame(loop);
  }

  measure();
  resume();

  const MEDIA_EVENTS = ["load", "loadeddata", "seeked"] as const;
  // Media events do not bubble, so they are caught on the way down.
  for (const name of MEDIA_EVENTS) container.addEventListener(name, measure, true);
  const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
  resizeObserver?.observe(container);
  const viewObserver =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => {
          visible = entries.at(-1)?.isIntersecting ?? true;
          resume();
        })
      : null;
  viewObserver?.observe(container);

  return {
    reveal(clientX, clientY) {
      const outer = container.getBoundingClientRect();
      const scale = layoutScale(outer);
      const at = (client: number | undefined, edge: number, offset: number, size: number) =>
        client === undefined ? size / 2 : Math.min(size, Math.max(0, (client - edge) / scale - offset));
      const x = at(clientX, outer.left, box.left, box.width);
      const y = at(clientY, outer.top, box.top, box.height);
      const duration = revealSeconds(box.width, box.height, x, y);
      start = { x, y, at: performance.now(), duration };
      return duration + AFTERGLOW;
    },
    setWipe(progress, direction = "ltr") {
      if (start) return;
      const next = Math.min(1, Math.max(0, progress));
      if (next === wipe && direction === wipeDir) return;
      wipe = next;
      wipeDir = direction;
      draw(0, performance.now() / 1000);
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(retryId);
      for (const name of MEDIA_EVENTS) container.removeEventListener(name, measure, true);
      resizeObserver?.disconnect();
      viewObserver?.disconnect();
    },
  };
}
