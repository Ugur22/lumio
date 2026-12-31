import type { ReceiptRow } from "../components/PriceReceipt";
import type { ProposedImage, VideoModel, VideoResolution } from "../types";
import { editSourcesOf, formatUsd, imageTier, referenceFee } from "./illustrations";
import { takesReferences } from "./providers";
import { SEEDANCE_25_FLASH_MODEL, SEEDANCE_25_MODEL, SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL, beatapiRates, videoPrice } from "./videos";

export interface Receipt {
  rows: ReceiptRow[];
  total: string;
  hint: string;
}

const toCents = (usd: number) => Math.round(usd * 100) / 100;
const formatCents = (usd: number) => usd.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const videoPriceLabel = (usd: number | null) => (usd === null ? "price unavailable" : `about ${formatCents(usd)}`);

const SEEDANCE_MODELS: VideoModel[] = [SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL, SEEDANCE_25_FLASH_MODEL, SEEDANCE_25_MODEL];

export function beatapiReceipt(model: VideoModel, resolution: VideoResolution, duration: number, clips: number, footage: number | null): Receipt | null {
  const rates = beatapiRates(model, resolution, true);
  if (!rates || videoPrice(model, resolution, duration, "beatapi") === null || clips === 0) return null;
  const output = rates.output * duration;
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
  const perSecond = Math.abs(total - output - rates.reference * footage) < 0.001;
  const clipDetail = perSecond ? `${footage}s × ${formatUsd(rates.reference)}` : `${footage}s, minimum charge`;
  const shapeHint = SEEDANCE_MODELS.includes(model) ? "Other shapes than 16:9 can cost a few percent more or less." : "Aspect ratio doesn't change the price.";
  return {
    // The clip takes the rounding difference, so the rows always add up to the total shown.
    rows: [video, { label, detail: clipDetail, amount: formatCents(toCents(total) - toCents(output)) }],
    total: formatCents(total),
    hint: `${clips === 1 ? "The full clip is" : "Full clips are"} billed, even for a short video. ${shapeHint}`,
  };
}

const IMAGE_HINT = "Each reference picture adds a small fee. Shape doesn't change the price; HD 2K and 3K do.";
const BEATAPI_IMAGE_HINT = "Shape doesn't change the price; resolution does.";

export function seedreamReceipt(offer: ProposedImage, size: string, price: number | null, refCount?: number): Receipt | null {
  const refs = refCount ?? (editSourcesOf(offer).length + (offer.character_ref_count ?? 0));
  if (!takesReferences(offer.image_provider) || refs === 0 || price === null) return null;
  const fee = referenceFee(offer);
  return {
    rows: [
      { label: "New picture", detail: imageTier(size) ?? "", amount: formatUsd(price - fee * refs) },
      { label: refs === 1 ? "Reference picture" : "Reference pictures", detail: fee ? `${refs} × ${formatUsd(fee)}` : `${refs} included`, amount: fee ? formatUsd(fee * refs) : "Free" },
    ],
    total: formatUsd(price),
    hint: offer.image_provider === "beatapi" ? BEATAPI_IMAGE_HINT : IMAGE_HINT,
  };
}
