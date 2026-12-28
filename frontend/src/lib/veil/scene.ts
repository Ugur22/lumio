import { blurLevels, gaussian, paintCover, thawAt, type BlurLevels } from "./blur";
import { DustField } from "./dust";

// The ring of light and the last specks fade over the finished picture.
const AFTERGLOW = 0.31;
const FEATHER = 80;
const MAX_LOW_EDGE = 160;
// Trying out two looks: "dust" is graded blur with dust, "mosaic" is large pixels and no dust.
const COVER_STYLE = "mosaic" as "dust" | "mosaic";
const MOSAIC_COLUMNS = 24;
// How much of a blurred copy lies over the pixels: 0 is hard blocks, 1 is only blur.
const MOSAIC_BLUR = 0.0;
// Radius of that blur, in blocks.
const MOSAIC_BLUR_RADIUS = 1.2;
// How solid the cover is: 1 hides the sharp picture completely, lower lets it show through.
const COVER_OPACITY = 0.85;
// The top part of the mosaic hides more: blocks twice as big, and solid. 0 turns this off.
const MOSAIC_TOP = 0.35;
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

/** Merges the blocks of the top rows two by two. */
function coarsenTop(rgb: Float32Array, width: number, rows: number) {
  for (let y = 0; y < rows; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const right = Math.min(x + 1, width - 1);
      const cells = [y * width + x, y * width + right, (y + 1) * width + x, (y + 1) * width + right];
      for (let channel = 0; channel < 3; channel++) {
        const mean = cells.reduce((sum, cell) => sum + rgb[cell * 3 + channel]!, 0) / 4;
        for (const cell of cells) rgb[cell * 3 + channel] = mean;
      }
    }
  }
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
  const baked = document.createElement("canvas");
  const grain = grainTile();

  let box: Box = { left: 0, top: 0, width: 0, height: 0 };
  let dpr = 1;
  let levels: BlurLevels | null = null;
  let softLevels: BlurLevels | null = null;
  // Share of the height that is solid.
  let solidTop = 0;
  let dust: DustField | null = null;
  let start: { x: number; y: number; at: number; duration: number } | null = null;
  let wipe = 0;
  let wipeDir: WipeDirection = "ltr";
  let frameId = 0;
  let last = 0;
  let visible = true;
  let retries = 0;
  let retryId = 0;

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

  function capture(media: Media, naturalWidth: number, naturalHeight: number, fit: string) {
    const mosaic = COVER_STYLE === "mosaic";
    const scale = mosaic ? MOSAIC_COLUMNS / box.width : Math.min(1 / 4, MAX_LOW_EDGE / Math.max(box.width, box.height));
    low.width = Math.max(16, Math.round(box.width * scale));
    low.height = Math.max(16, Math.round(box.height * scale));
    const lowCtx = low.getContext("2d", { willReadFrequently: true });
    if (!lowCtx) return;
    let cropWidth = naturalWidth;
    let cropHeight = naturalHeight;
    if (fit === "cover") {
      const cover = Math.max(box.width / naturalWidth, box.height / naturalHeight);
      cropWidth = box.width / cover;
      cropHeight = box.height / cover;
    }
    lowCtx.imageSmoothingQuality = "high";
    lowCtx.drawImage(media, (naturalWidth - cropWidth) / 2, (naturalHeight - cropHeight) / 2, cropWidth, cropHeight, 0, 0, low.width, low.height);
    const pixels = lowCtx.getImageData(0, 0, low.width, low.height).data;
    if (media instanceof HTMLVideoElement && isBlank(pixels)) {
      retry(media);
      return;
    }
    levels = blurLevels(pixels, low.width, low.height);
    softLevels = null;
    if (mosaic) {
      const rows = Math.min(Math.floor((low.height * MOSAIC_TOP) / 2) * 2, low.height);
      coarsenTop(levels.light, low.width, rows);
      solidTop = rows / low.height;
      levels.heavy = levels.half = levels.light;
      const soft = gaussian(levels.light, low.width, low.height, MOSAIC_BLUR_RADIUS);
      softLevels = { ...levels, half: soft, light: soft, heavy: soft };
    }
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
      const top = Math.round(baked.height * solidTop);
      const rest = baked.height - top;
      if (top > 0) ctx.drawImage(baked, 0, 0, baked.width, top, 0, 0, baked.width, top);
      ctx.globalAlpha = COVER_OPACITY;
      if (rest > 0) ctx.drawImage(baked, 0, top, baked.width, rest, 0, top, baked.width, rest);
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
      cancelAnimationFrame(frameId);
      clearTimeout(retryId);
      for (const name of MEDIA_EVENTS) container.removeEventListener(name, measure, true);
      resizeObserver?.disconnect();
      viewObserver?.disconnect();
    },
  };
}
