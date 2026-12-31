import type { Profile } from "../types";

export type ImageSize = Profile["image_size"];

// BeatAPI's Seedream models, mirroring MODELS in app/image_beatapi.py. Prices stay on the server, which sends them with every card.
export const BEATAPI_IMAGE_MODELS = [
  { value: "seedream-5.5", label: "Seedream 5.5", resolutions: ["1K", "1.5K", "2K"], note: "Charges a small fee per reference picture. 1.5K costs the same as 1K." },
  { value: "seedream-5.5-beta", label: "Seedream 5.5 Beta", resolutions: ["1K", "1.5K", "2K", "3K"], note: "Reference pictures are free. 2K costs the same as 1.5K." },
];
export const DEFAULT_BEATAPI_IMAGE_MODEL = "seedream-5.5";
export const DEFAULT_BEATAPI_SIZE: ImageSize = "1.5K 1:1";

export const BEATAPI_RATIOS = ["21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16", "auto"] as const;

const SIZE = /^([\d.]+K) (\d+:\d+|auto)$/;

// A BeatAPI size is a resolution and a ratio ("2K 16:9"), because BeatAPI does not take pixels.
export function parseBeatapiSize(size: string): { resolution: string; ratio: string } | null {
  const found = SIZE.exec(size);
  return found?.[1] && found[2] ? { resolution: found[1], ratio: found[2] } : null;
}

export const beatapiImageModel = (model: string | null | undefined) => BEATAPI_IMAGE_MODELS.find((m) => m.value === model);

// The same size for another model; a resolution it does not have becomes 2K, which every model has.
export function beatapiSizeFor(model: string, size: string): ImageSize {
  const parsed = parseBeatapiSize(size);
  if (!parsed) return DEFAULT_BEATAPI_SIZE;
  const resolution = beatapiImageModel(model)?.resolutions.includes(parsed.resolution) ? parsed.resolution : "2K";
  return `${resolution} ${parsed.ratio}` as ImageSize;
}
