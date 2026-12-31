import { imageUrl, videoUrl } from "../api";
import type { ImageRef, MediaItem, Message, Role, VideoRef } from "../types";
import { imageMetaText } from "./illustrations";
import { videoModelName } from "./videos";

export type MediaKind = "image" | "video";
export type MediaFilter = "all" | "image" | "video";
export type MediaSort = "newest" | "oldest";

export interface ChatMediaItem {
  // Unique per occurrence in the chat so React keys never collide.
  key: string;
  id: string;
  kind: MediaKind;
  url: string;
  role: Role;
  chatId?: string;
  chatTitle?: string;
  archived?: boolean;
  turnIndex: number;
  messageIndex: number;
  created: string;
  prompt: string | null;
  meta: string;
  duration: number | null;
  ratio: string | null;
  filename: string;
  label: string;
}

export interface MediaGroup {
  key: string;
  label: string;
  items: ChatMediaItem[];
}

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

const MARKER_RE = /\[\[(img|vid):([0-9a-f]{32})\]\]/g;
const DAY_MS = 86_400_000;

export function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function imageItem(chatId: string, ref: ImageRef, msg: Message, messageIndex: number): ChatMediaItem {
  const ext = EXT_BY_MIME[ref.media_type] ?? "png";
  const generatedMeta = imageMetaText({
    model: ref.model,
    size: ref.size,
    editOf: ref.edit_of,
    editSources: ref.edit_sources,
  });
  const prompt = ref.prompt?.trim() ? ref.prompt.trim() : null;
  const roleLabel = msg.role === "user" ? "Attached image" : "Illustration";
  return {
    key: `image:${ref.id}:${messageIndex}`,
    id: ref.id,
    kind: "image",
    url: imageUrl(chatId, ref.id),
    role: msg.role,
    chatId,
    turnIndex: Math.floor(messageIndex / 2),
    messageIndex,
    created: ref.created ?? msg.created,
    prompt,
    meta: generatedMeta || (msg.role === "user" ? "Uploaded image" : ""),
    duration: null,
    ratio: null,
    filename: `lumio-${ref.id.slice(0, 8)}.${ext}`,
    label: prompt ? `${roleLabel}: ${prompt.slice(0, 80)}` : roleLabel,
  };
}

function videoItem(chatId: string, ref: VideoRef, msg: Message, messageIndex: number): ChatMediaItem {
  const ext = EXT_BY_MIME[ref.media_type] ?? "mp4";
  const parts = [
    ref.model ? videoModelName(ref.model) : null,
    ref.resolution,
    ref.ratio,
    ref.duration ? `${ref.duration}s` : null,
    ref.model ? (ref.audio === false ? "Silent" : "Audio") : null,
  ].filter(Boolean);
  const prompt = ref.prompt?.trim() ? ref.prompt.trim() : null;
  const roleLabel = msg.role === "user" ? "Attached video" : "Generated video";
  return {
    key: `video:${ref.id}:${messageIndex}`,
    id: ref.id,
    kind: "video",
    url: videoUrl(chatId, ref.id),
    role: msg.role,
    chatId,
    turnIndex: Math.floor(messageIndex / 2),
    messageIndex,
    created: ref.created ?? msg.created,
    prompt,
    meta: parts.join(" · ") || (msg.role === "user" ? "Uploaded video" : ""),
    duration: ref.duration ?? null,
    ratio: ref.ratio ?? null,
    filename: ref.filename?.trim() || `lumio-${ref.id.slice(0, 8)}.${ext}`,
    label: prompt ? `${roleLabel}: ${prompt.slice(0, 80)}` : roleLabel,
  };
}

// Collects all stored images and videos from a chat in chronological reading order.
export function collectChatMedia(chatId: string | null, messages: Message[]): ChatMediaItem[] {
  if (!chatId || messages.length === 0) return [];
  const items: ChatMediaItem[] = [];

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg) continue;
    const imgs = msg.images ?? [];
    const vids = msg.videos ?? [];
    if (imgs.length === 0 && vids.length === 0) continue;

    if (msg.role === "assistant") {
      // Follow inline [[img:<id>]] / [[vid:<id>]] order when present so gallery matches reading order.
      const imgById = new Map(imgs.map((r) => [r.id, r]));
      const vidById = new Map(vids.map((v) => [v.id, v]));
      const seenImg = new Set<string>();
      const seenVid = new Set<string>();

      for (const m of msg.content.matchAll(MARKER_RE)) {
        const markerKind = m[1];
        const id = m[2];
        if (!id) continue;
        if (markerKind === "img") {
          const ref = imgById.get(id);
          if (ref && !seenImg.has(id)) {
            seenImg.add(id);
            items.push(imageItem(chatId, ref, msg, i));
          }
        } else if (markerKind === "vid") {
          const ref = vidById.get(id);
          if (ref && !seenVid.has(id)) {
            seenVid.add(id);
            items.push(videoItem(chatId, ref, msg, i));
          }
        }
      }
      for (const ref of imgs) {
        if (!seenImg.has(ref.id)) items.push(imageItem(chatId, ref, msg, i));
      }
      for (const ref of vids) {
        if (!seenVid.has(ref.id)) items.push(videoItem(chatId, ref, msg, i));
      }
    } else {
      for (const ref of imgs) items.push(imageItem(chatId, ref, msg, i));
      for (const ref of vids) items.push(videoItem(chatId, ref, msg, i));
    }
  }

  return items;
}

export function filterAndSortMedia(items: ChatMediaItem[], filter: MediaFilter, sort: MediaSort): ChatMediaItem[] {
  const filtered = filter === "all" ? items : items.filter((item) => item.kind === filter);
  return sort === "newest" ? [...filtered].reverse() : filtered;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function mediaDateLabel(iso: string, now = new Date()): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Earlier";
  const today = startOfDay(now);
  const t = startOfDay(parsed);
  if (t >= today) return "Today";
  if (t >= today - DAY_MS) return "Yesterday";
  if (t >= today - 7 * DAY_MS) return "Previous 7 days";
  return parsed.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

export function toGalleryItem(item: MediaItem): ChatMediaItem {
  const prompt = item.prompt?.trim() ? item.prompt.trim() : null;
  if (item.kind === "video") {
    const ext = EXT_BY_MIME[item.media_type] ?? "mp4";
    const parts = [
      item.model ? videoModelName(item.model) : null,
      item.resolution,
      item.ratio,
      item.duration ? `${item.duration}s` : null,
      item.model ? (item.audio === false ? "Silent" : "Audio") : null,
    ].filter(Boolean);
    const roleLabel = item.role === "user" ? "Attached video" : "Generated video";
    return {
      key: `video:${item.chat_id}:${item.id}:${item.message_index}`,
      id: item.id,
      kind: "video",
      url: videoUrl(item.chat_id, item.id),
      role: item.role,
      chatId: item.chat_id,
      chatTitle: item.chat_title,
      archived: item.archived,
      turnIndex: Math.floor(item.message_index / 2),
      messageIndex: item.message_index,
      created: item.created,
      prompt,
      meta: parts.join(" · ") || (item.role === "user" ? "Uploaded video" : ""),
      duration: item.duration ?? null,
      ratio: item.ratio ?? null,
      filename: item.filename?.trim() || `lumio-${item.id.slice(0, 8)}.${ext}`,
      label: prompt ? `${roleLabel}: ${prompt.slice(0, 80)}` : roleLabel,
    };
  }
  const ext = EXT_BY_MIME[item.media_type] ?? "png";
  const generatedMeta = imageMetaText({
    model: item.model,
    size: item.size,
    editOf: item.edit_of,
    editSources: item.edit_sources,
  });
  const roleLabel = item.role === "user" ? "Attached image" : "Illustration";
  return {
    key: `image:${item.chat_id}:${item.id}:${item.message_index}`,
    id: item.id,
    kind: "image",
    url: imageUrl(item.chat_id, item.id),
    role: item.role,
    chatId: item.chat_id,
    chatTitle: item.chat_title,
    archived: item.archived,
    turnIndex: Math.floor(item.message_index / 2),
    messageIndex: item.message_index,
    created: item.created,
    prompt,
    meta: generatedMeta || (item.role === "user" ? "Uploaded image" : ""),
    duration: null,
    ratio: null,
    filename: `lumio-${item.id.slice(0, 8)}.${ext}`,
    label: prompt ? `${roleLabel}: ${prompt.slice(0, 80)}` : roleLabel,
  };
}

export function groupMediaByDate(items: ChatMediaItem[], now = new Date()): MediaGroup[] {
  const groups: MediaGroup[] = [];
  for (const item of items) {
    const label = mediaDateLabel(item.created, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) {
      last.items.push(item);
    } else {
      groups.push({ key: `${label}-${groups.length}`, label, items: [item] });
    }
  }
  return groups;
}
