import type { ReceiptRow } from "../components/PriceReceipt";
import type { ProposedImage, VideoModel, VideoResolution } from "../types";
import { editSourcesOf, formatUsd, imageTier } from "./illustrations";
import { beatapiRates, videoPrice } from "./videos";

export interface Receipt {
  rows: ReceiptRow[];
  total: string;
  hint: string;
}

// Seedream's charge for each input picture, already included in the prices the server sends.
export const MODELARK_REF_FEE = 0.008;

const toCents = (usd: number) => Math.round(usd * 100) / 100;
const formatCents = (usd: number) => usd.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const videoPriceLabel = (usd: number | null) => (usd === null ? "price unavailable" : `about ${formatCents(usd)}`);

export function beatapiReceipt(model: VideoModel, resolution: VideoResolution, duration: number, clips: number, footage: number | null): Receipt | null {
  const rates = beatapiRates(model, resolution);
  const output = videoPrice(model, resolution, duration, "beatapi");
  if (!rates || output === null || clips === 0) return null;
  const label = clips === 1 ? "Reference clip" : `${clips} reference clips`;
  const video = { label: "New video", detail: `${duration}s × ${formatUsd(rates.output)}`, amount: formatCents(output) };
  const total = videoPrice(model, resolution, duration, "beatapi", footage);
  if (footage === null || total === null) {
    return {
      rows: [video, { label, detail: "length unknown", amount: "Unknown" }],
      total: "Unavailable",
      hint: "Reference clips are billed per second, but this length could not be read. The real cost will be higher than the new video alone.",
    };
  }
  return {
    // The clip takes the rounding difference, so the rows always add up to the total shown.
    rows: [video, { label, detail: `${footage}s × ${formatUsd(rates.reference)}`, amount: formatCents(toCents(total) - toCents(output)) }],
    total: formatCents(total),
    hint: `${clips === 1 ? "The full clip is" : "Full clips are"} billed, even for a short video. Aspect ratio doesn't change the price.`,
  };
}

const IMAGE_HINT = "Each reference picture adds a small fee. Shape doesn't change the price; HD 2K does.";

export function seedreamReceipt(offer: ProposedImage, size: string, price: number | null): Receipt | null {
  const refs = editSourcesOf(offer).length;
  if (offer.image_provider !== "modelark" || refs === 0 || price === null) return null;
  return {
    rows: [
      { label: "New picture", detail: imageTier(size) ?? "", amount: formatUsd(price - MODELARK_REF_FEE * refs) },
      { label: refs === 1 ? "Reference picture" : "Reference pictures", detail: `${refs} × ${formatUsd(MODELARK_REF_FEE)}`, amount: formatUsd(MODELARK_REF_FEE * refs) },
    ],
    total: formatUsd(price),
    hint: IMAGE_HINT,
  };
}
