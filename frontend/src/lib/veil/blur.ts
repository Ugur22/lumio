const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export const smooth = (v: number) => {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
};

// Blur radii as a share of the media width: 4.5px and 11px on a 495px wide video.
export const LIGHT_BLUR = 0.0091;
export const HEAVY_BLUR = 0.0222;
const DESATURATE = 0.2;

/** 0 in the middle window, 1 at the edges; x and y run from -1 to 1. The blur and the dust share this one shape. */
export const veilShape = (x: number, y: number) => smooth((Math.hypot(x, y) - 0.36) / 0.82);

/** How far the thaw has got at `distance` from its origin: 0 is covered, 1 is clear. */
export const thawAt = (distance: number, radius: number, feather: number) => (radius <= 0 ? 0 : smooth((radius - distance) / feather));

export interface BlurLevels {
  width: number;
  height: number;
  half: Float32Array;
  light: Float32Array;
  heavy: Float32Array;
}

export function gaussian(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 2.6));
  const kernel = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = kernel.reduce((a, b) => a + b, 0);

  const pass = (from: Float32Array, horizontal: boolean) => {
    const out = new Float32Array(from.length);
    const last = (horizontal ? width : height) - 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = -radius; i <= radius; i++) {
          const at = Math.min(last, Math.max(0, (horizontal ? x : y) + i));
          const p = (horizontal ? y * width + at : at * width + x) * 3;
          const k = kernel[i + radius]! / total;
          r += k * from[p]!;
          g += k * from[p + 1]!;
          b += k * from[p + 2]!;
        }
        const o = (y * width + x) * 3;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
      }
    }
    return out;
  };
  return pass(pass(src, true), false);
}

export function blurLevels(rgba: Uint8ClampedArray, width: number, height: number): BlurLevels {
  const src = new Float32Array(width * height * 3);
  for (let i = 0, j = 0; j < src.length; i += 4, j += 3) {
    src[j] = rgba[i]!;
    src[j + 1] = rgba[i + 1]!;
    src[j + 2] = rgba[i + 2]!;
  }
  const lightSigma = LIGHT_BLUR * width;
  const heavySigma = HEAVY_BLUR * width;
  const light = gaussian(src, width, height, lightSigma);
  return {
    width,
    height,
    half: gaussian(src, width, height, lightSigma / 2),
    light,
    heavy: gaussian(light, width, height, Math.sqrt(heavySigma ** 2 - lightSigma ** 2)),
  };
}

/** Writes the cover into `out`: blur and desaturation ease to nothing, then the cover fades, as `thaw(x, y)` goes 0 to 1. */
export function paintCover(levels: BlurLevels, out: Uint8ClampedArray, thaw: (x: number, y: number) => number) {
  const { width, height, half, light, heavy } = levels;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const s = i * 3;
      const d = i * 4;
      const cover = 1 - thaw((x + 0.5) / width, (y + 0.5) / height);
      if (cover <= 0) {
        out[d + 3] = 0;
        continue;
      }
      const edge = veilShape(((x + 0.5) / width) * 2 - 1, ((y + 0.5) / height) * 2 - 1);
      const full = Math.max(0, cover * 2 - 1);
      const r = mix(half[s]!, mix(light[s]!, heavy[s]!, edge), full);
      const g = mix(half[s + 1]!, mix(light[s + 1]!, heavy[s + 1]!, edge), full);
      const b = mix(half[s + 2]!, mix(light[s + 2]!, heavy[s + 2]!, edge), full);
      const grey = 0.299 * r + 0.587 * g + 0.114 * b;
      out[d] = mix(r, grey, DESATURATE * cover);
      out[d + 1] = mix(g, grey, DESATURATE * cover);
      out[d + 2] = mix(b, grey, DESATURATE * cover);
      out[d + 3] = cover >= 0.5 ? 255 : 255 * smooth(cover * 2);
    }
  }
}
