export interface NormalizedFace {
  /** Normalized left edge in [0, 1]. */
  x: number;
  /** Normalized top edge in [0, 1]. */
  y: number;
  /** Normalized width in [0, 1]. */
  width: number;
  /** Normalized height in [0, 1]. */
  height: number;
}

const MAX_CACHE = 200;
const faceCache = new Map<string, NormalizedFace[]>();
const inflight = new Map<string, Promise<NormalizedFace[] | null>>();

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Expands a tight inner-face box (brows to chin) to cover forehead, hairline, ears, and jaw
 * so no recognizable facial edges leak around the heavy mosaic.
 */
export function expandFaceBox(face: NormalizedFace): NormalizedFace {
  const padX = face.width * 0.34;
  const padTop = face.height * 0.48;
  const padBottom = face.height * 0.28;
  const x0 = clamp01(face.x - padX);
  const y0 = clamp01(face.y - padTop);
  const x1 = clamp01(face.x + face.width + padX);
  const y1 = clamp01(face.y + face.height + padBottom);
  return {
    x: x0,
    y: y0,
    width: Math.max(0, x1 - x0),
    height: Math.max(0, y1 - y0),
  };
}

function cacheFaces(key: string, faces: NormalizedFace[]) {
  if (faceCache.size >= MAX_CACHE) {
    const oldest = faceCache.keys().next().value;
    if (oldest !== undefined) faceCache.delete(oldest);
  }
  faceCache.set(key, faces);
}

/** Returns cached face boxes immediately if available, or null if not yet detected. */
export function getCachedFaces(cacheKey: string | undefined): NormalizedFace[] | null {
  if (!cacheKey) return null;
  return faceCache.get(cacheKey) ?? null;
}

/**
 * Runs local client-side BlazeFace detection on an already-cropped canvas and returns
 * expanded normalized face boxes in [0, 1]. Returns null if detection is unavailable.
 */
export async function detectFaces(
  source: HTMLCanvasElement,
  cacheKey?: string,
): Promise<NormalizedFace[] | null> {
  if (cacheKey) {
    const cached = faceCache.get(cacheKey);
    if (cached) return cached;
    const pending = inflight.get(cacheKey);
    if (pending) return pending;
  }

  if (
    typeof window === "undefined" ||
    typeof WebAssembly === "undefined" ||
    source.width < 16 ||
    source.height < 16
  ) {
    return null;
  }

  const run = (async (): Promise<NormalizedFace[] | null> => {
    try {
      const { loadFaceDetector } = await import("./faceRuntime");
      const detector = await loadFaceDetector();
      if (!detector) return null;
      const result = detector.detect(source);
      const faces: NormalizedFace[] = [];
      for (const det of result.detections) {
        const b = det.boundingBox;
        if (!b || b.width <= 0 || b.height <= 0) continue;
        faces.push(
          expandFaceBox({
            x: b.originX / source.width,
            y: b.originY / source.height,
            width: b.width / source.width,
            height: b.height / source.height,
          }),
        );
      }
      if (cacheKey) cacheFaces(cacheKey, faces);
      return faces;
    } catch {
      return null;
    } finally {
      if (cacheKey) inflight.delete(cacheKey);
    }
  })();

  if (cacheKey) inflight.set(cacheKey, run);
  return run;
}
