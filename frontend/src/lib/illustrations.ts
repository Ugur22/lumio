import type { Brainstorm, FailedImage, FailedVideo, ProposedImage, ProposedVideo } from "../types";
import { MODELARK_MODEL } from "./providers";

// Splits a reply into text, stored illustrations/videos and pending placeholders.
// The model writes `[[image: ...]]`; the server swaps each for `[[img:<id>]]` once the picture exists (or `[[vid:<id>]]` for videos).
export interface Illustration {
  id: string;
  url: string;
  prompt: string | null;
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

// "1792x1024" as a CSS aspect ratio; sizes without both sides fall back to square.
export function aspectOf(size: string): string {
  const found = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(size.trim());
  return found && Number(found[1]) && Number(found[2]) ? `${found[1]} / ${found[2]}` : "1 / 1";
}

// What "Copy" puts on the clipboard: the story text without markers or placeholders.
export function copyText(content: string): string {
  return content.replace(MARKER, "").replace(/\n{3,}/g, "\n\n").trim();
}

export const formatUsd = (usd: number) =>
  usd.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 4 });

// The offer at the size the user picked, with the price of that size.
export function withSize(offer: ProposedImage, picked: string | undefined): ProposedImage {
  const choice = offer.sizes.find((s) => s.size === picked);
  return choice ? { ...offer, ...choice } : offer;
}

export function totalPrice(offers: ProposedImage[]): number | null {
  return offers.reduce<number | null>((sum, o) => (sum === null || o.price === null ? null : sum + o.price), 0);
}

export const priceLabel = (usd: number | null) => (usd === null ? "price unavailable" : `about ${formatUsd(usd)}`);

export const imageModelName = (model: string) => (model === MODELARK_MODEL ? "Seedream 5.5" : model);
