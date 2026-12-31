import type { Brainstorm, Character, FailedImage, FailedVideo, Profile, ProposedImage, ProposedVideo } from "../types";
import { MODELARK_MODEL, takesReferences } from "./providers";
import { beatapiImageModel, parseBeatapiSize } from "./seedream";

// Splits a reply into text, stored illustrations/videos and pending placeholders.
// The model writes `[[image: ...]]`; the server swaps each for `[[img:<id>]]` once the picture exists (or `[[vid:<id>]]` for videos).
export interface Illustration {
  id: string;
  url: string;
  prompt: string | null;
  model?: string | null;
  size?: string | null;
  editOf?: string | null;
  editSources?: string[];
}

export function editSourcesOf(item: { edit_of?: string | null; edit_sources?: string[] }): string[] {
  if (item.edit_sources && item.edit_sources.length > 0) return item.edit_sources;
  return item.edit_of ? [item.edit_of] : [];
}

export interface VideoItem {
  id: string;
  url: string;
  prompt: string | null;
  model?: string | null;
  resolution?: string | null;
  ratio?: string | null;
  duration?: number | null;
  audio?: boolean;
  sourceImages?: string[];
  sourceVideos?: string[];
}

export function sourceImagesOf(item: { source_image?: string | null; source_images?: string[] } | null | undefined): string[] {
  if (item?.source_images && item.source_images.length > 0) return item.source_images;
  return item?.source_image ? [item.source_image] : [];
}

export function sourceVideosOf(item: { source_videos?: string[] } | null | undefined): string[] {
  return item?.source_videos && item.source_videos.length > 0 ? item.source_videos : [];
}

export type Segment =
  | { kind: "text"; text: string }
  | { kind: "image"; illustration: Illustration }
  | { kind: "failed"; failure: FailedImage }
  | { kind: "proposed"; offer: ProposedImage }
  | { kind: "video"; video: VideoItem }
  | { kind: "failed_video"; failure: FailedVideo }
  | { kind: "proposed_video"; offer: ProposedVideo }
  | { kind: "brainstorm"; storm: Brainstorm; result: BrainstormResult | null; pictureAfter: boolean }
  | { kind: "pending" }
  | { kind: "pending_video" }
  | { kind: "asking" };

// What the answers of a question card led to; the card shows it itself.
export type BrainstormResult =
  | { kind: "proposed"; offer: ProposedImage }
  | { kind: "image"; illustration: Illustration }
  | { kind: "failed"; failure: FailedImage };

const MARKER = /\[\[(?:(?:image|video):[\s\S]*?|(img|vid):([0-9a-f]{32}))\]\]/g;
const BRAINSTORM = /^\[\[image:\s*brainstorm\s*(?::|\]\])/i;
const VIDEO_DIR = /^\[\[video:/;
const OPENERS = ["[[image:", "[[img:", "[[video:", "[[vid:"];

// While streaming, a directive may be cut mid-way ("[[ima"); drop that tail so it never flashes as text.
function withoutPartialTail(text: string): string {
  const start = text.lastIndexOf("[[");
  if (start >= 0) {
    const tail = text.slice(start);
    if (!tail.includes("]]") && OPENERS.some((o) => o.startsWith(tail) || tail.startsWith(o))) return text.slice(0, start);
  }
  return text.endsWith("[") && !text.endsWith("[[") ? text.slice(0, -1) : text;
}

// Only ids in `known` (that message's own images) become pictures, so reply text can't point at other files.
// `illustrate` is whether the turn was sent with Illustrate on; when off, directives the model echoes from earlier
// chapters are dropped silently, since the server strips them at `done` and no picture will follow.
export function splitReply(
  content: string,
  known: Illustration[],
  streaming: boolean,
  illustrate = true,
  failures: FailedImage[] = [],
  offers: ProposedImage[] = [],
  storm: Brainstorm | null = null,
  videos: VideoItem[] = [],
  failedVideos: FailedVideo[] = [],
  proposedVideos: ProposedVideo[] = [],
): Segment[] {
  const byId = new Map(known.map((i) => [i.id, i]));
  const videoById = new Map(videos.map((v) => [v.id, v]));
  const source = streaming ? withoutPartialTail(content) : content;
  const out: Segment[] = [];
  const pushText = (text: string) => {
    if (text.trim() !== "") out.push({ kind: "text", text });
  };

  const markers = [...source.matchAll(MARKER)];
  const firstBrainstorm = markers.find((m) => BRAINSTORM.test(m[0]));
  const result = cardResult(source, storm, byId, failures, offers);
  let last = 0;
  for (const m of markers) {
    pushText(source.slice(last, m.index));
    last = m.index + m[0].length;
    const kind = m[1];
    const id = m[2];
    if (id === undefined) {
      if (VIDEO_DIR.test(m[0])) {
        if (streaming) out.push({ kind: "pending_video" });
        continue;
      }
      // A directive still in the text: the picture is on its way while streaming, stale otherwise.
      if (streaming && illustrate && (!firstBrainstorm || m === firstBrainstorm)) out.push({ kind: firstBrainstorm ? "asking" : "pending" });
      continue;
    }
    if (kind === "vid") {
      const video = videoById.get(id);
      if (video) out.push({ kind: "video", video });
      const vfail = failedVideos.find((f) => f.id === id);
      if (vfail) out.push({ kind: "failed_video", failure: vfail });
      const voffer = proposedVideos.find((o) => o.id === id);
      if (voffer) out.push({ kind: "proposed_video", offer: voffer });
      continue;
    }
    if (result && id === storm?.offer_id) continue;
    const illustration = byId.get(id);
    if (illustration) out.push({ kind: "image", illustration });
    const failure = failures.find((f) => f.id === id);
    if (failure) out.push({ kind: "failed", failure });
    const offer = offers.find((o) => o.id === id);
    if (offer) out.push({ kind: "proposed", offer });
    if (storm?.id === id) {
      const pictureAfter = markers.some((o) => o.index > m.index && byId.has(o[2] ?? "") && !(result && o[2] === storm.offer_id));
      out.push({ kind: "brainstorm", storm, result, pictureAfter });
    }
  }
  pushText(source.slice(last));
  return out;
}

// While a new description is due, what `offer_id` names belongs to the earlier answers and stays where it was.
function cardResult(content: string, storm: Brainstorm | null, images: Map<string, Illustration>, failures: FailedImage[], offers: ProposedImage[]): BrainstormResult | null {
  if (!storm?.offer_id || storm.description_due || !content.includes(`[[img:${storm.id}]]`)) return null;
  const offer = offers.find((o) => o.id === storm.offer_id);
  if (offer) return { kind: "proposed", offer };
  const illustration = images.get(storm.offer_id);
  if (illustration) return { kind: "image", illustration };
  const failure = failures.find((f) => f.id === storm.offer_id);
  return failure ? { kind: "failed", failure } : null;
}

// Whether the provider picks the shape, so it is not known until the picture is there.
export const isAutoSize = (size: string) => size === "auto" || parseBeatapiSize(size)?.ratio === "auto";

// "1792x1024" or BeatAPI's "2K 16:9" as a CSS aspect ratio; sizes without both sides fall back to square.
export function aspectOf(size: string): string {
  const found = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(size.trim());
  if (found && Number(found[1]) && Number(found[2])) return `${found[1]} / ${found[2]}`;
  const ratio = parseBeatapiSize(size)?.ratio;
  return ratio && ratio !== "auto" ? ratio.replace(":", " / ") : "1 / 1";
}

// What "Copy" puts on the clipboard: the story text without markers or placeholders.
export function copyText(content: string): string {
  return content.replace(MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
}

export const formatUsd = (usd: number) =>
  usd.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });

// Seedream's charge at ModelArk for each input picture, already included in the prices the server sends.
const MODELARK_REF_FEE = 0.008;
const MAX_REFS = 10;

export const referenceFee = (offer: ProposedImage): number =>
  offer.reference_fee ?? (offer.image_provider === "modelark" ? MODELARK_REF_FEE : 0);

// The offer at the size the user picked, with the price of that size.
export function withSize(offer: ProposedImage, picked: string | undefined): ProposedImage {
  const choice = offer.sizes.find((s) => s.size === picked);
  return choice ? { ...offer, ...choice } : offer;
}

// Recomputes reference count & price when the user toggles character references on a price card.
export function withOfferCharacters(
  offer: ProposedImage,
  pickedSize: string | undefined,
  pickedCharacterIds: string[] | undefined,
  library: Character[] | undefined,
): { size: string; price: number | null; characterIds: string[]; totalRefs: number } {
  const sized = withSize(offer, pickedSize);
  const editCount = editSourcesOf(offer).length;
  const origCharRefs = offer.character_ref_count ?? 0;
  const origCharIds = offer.character_ids ?? [];
  if (pickedCharacterIds === undefined) {
    return {
      size: sized.size,
      price: sized.price,
      characterIds: origCharIds,
      totalRefs: editCount + origCharRefs,
    };
  }
  const byId = new Map((library ?? []).map((c) => [c.id, c]));
  const room = Math.max(MAX_REFS - editCount, 0);
  const nextCharRefs =
    takesReferences(offer.image_provider)
      ? Math.min(
          pickedCharacterIds.reduce((sum, id) => sum + (byId.get(id)?.images.length ?? 0), 0),
          room,
        )
      : 0;
  const deltaRefs = nextCharRefs - origCharRefs;
  const adjustedPrice =
    sized.price !== null
      ? Math.round((sized.price + deltaRefs * referenceFee(offer)) * 10000) / 10000
      : sized.price;
  return {
    size: sized.size,
    price: adjustedPrice,
    characterIds: pickedCharacterIds,
    totalRefs: editCount + nextCharRefs,
  };
}

export function totalPrice(offers: ProposedImage[]): number | null {
  return offers.reduce<number | null>((sum, o) => (sum === null || o.price === null ? null : sum + o.price), 0);
}

export const priceLabel = (usd: number | null) => (usd === null ? "price unavailable" : `about ${formatUsd(usd)}`);

export const imageModelName = (model: string) => (model === MODELARK_MODEL ? "Seedream 5.5" : (beatapiImageModel(model)?.label ?? model));

// Where a profile's pictures come from, or null when that is its chat provider.
export function directImageLabel(profile: Pick<Profile, "image_provider" | "image_model">): string | null {
  if (!takesReferences(profile.image_provider)) return null;
  return `${profile.image_provider === "beatapi" ? "BeatAPI" : "ModelArk"} · ${imageModelName(profile.image_model ?? "")}`;
}

// BeatAPI ratios by name, as the shape picker shows them.
export const RATIO_NAMES: Record<string, string> = {
  "21:9": "Cinema", "16:9": "Wide", "3:2": "Photo", "4:3": "Classic", "1:1": "Square", "3:4": "Vertical", "2:3": "Portrait", "9:16": "Phone", auto: "Auto",
};

const SIZE_LABELS: Record<string, { shape: string; tier?: string }> = {
  // ModelArk 1.5K Standard
  "2688x896": { shape: "Strip 3:1", tier: "1.5K" },
  "2352x1008": { shape: "Cinema 21:9", tier: "1.5K" },
  "2048x1152": { shape: "Wide 16:9", tier: "1.5K" },
  "1872x1248": { shape: "Photo 3:2", tier: "1.5K" },
  "1536x1536": { shape: "Square 1:1", tier: "1.5K" },
  "1248x1872": { shape: "Portrait 2:3", tier: "1.5K" },
  "1152x2048": { shape: "Phone 9:16", tier: "1.5K" },
  // ModelArk 2K HD
  "3456x1152": { shape: "Strip 3:1", tier: "HD 2K" },
  "3136x1344": { shape: "Cinema 21:9", tier: "HD 2K" },
  "2816x1584": { shape: "Wide 16:9", tier: "HD 2K" },
  "2496x1664": { shape: "Photo 3:2", tier: "HD 2K" },
  "2048x2048": { shape: "Square 1:1", tier: "HD 2K" },
  "1664x2496": { shape: "Portrait 2:3", tier: "HD 2K" },
  "1584x2816": { shape: "Phone 9:16", tier: "HD 2K" },
  // ModelArk 3K
  "4896x1632": { shape: "Strip 3:1", tier: "3K" },
  "4368x1872": { shape: "Cinema 21:9", tier: "3K" },
  "3840x2160": { shape: "Wide 16:9", tier: "3K" },
  "3504x2336": { shape: "Photo 3:2", tier: "3K" },
  "2880x2880": { shape: "Square 1:1", tier: "3K" },
  "2336x3504": { shape: "Portrait 2:3", tier: "3K" },
  "2160x3840": { shape: "Phone 9:16", tier: "3K" },
  // Venice / legacy
  "1792x1024": { shape: "Wide 16:9" },
  "1536x1024": { shape: "Photo 3:2" },
  "1024x1024": { shape: "Square 1:1" },
  "512x512": { shape: "Square 1:1" },
  "256x256": { shape: "Square 1:1" },
  "1024x1536": { shape: "Portrait 2:3" },
  "1024x1792": { shape: "Phone 9:16" },
  auto: { shape: "Auto" },
};

export const imageTier = (size: string): string | undefined => SIZE_LABELS[size]?.tier ?? parseBeatapiSize(size)?.resolution;

export function imageMetaText(illustration: Pick<Illustration, "model" | "size" | "editOf" | "editSources">): string {
  const parts: string[] = [];
  if (illustration.model) parts.push(imageModelName(illustration.model));
  if (illustration.size) {
    const info = SIZE_LABELS[illustration.size];
    const beatapi = parseBeatapiSize(illustration.size);
    if (beatapi) {
      parts.push([RATIO_NAMES[beatapi.ratio], beatapi.ratio].filter((p) => p && p !== "auto").join(" "), beatapi.resolution);
    } else if (info) {
      parts.push(info.shape);
      if (info.tier) parts.push(info.tier);
      if (illustration.size !== "auto") parts.push(illustration.size.replace("x", "×"));
    } else {
      parts.push(illustration.size.replace("x", "×"));
    }
  }
  const refs = editSourcesOf({ edit_of: illustration.editOf, edit_sources: illustration.editSources }).length;
  if (refs === 1) parts.push("1 reference");
  else if (refs > 1) parts.push(`${refs} references`);
  return parts.join(" · ");
}
