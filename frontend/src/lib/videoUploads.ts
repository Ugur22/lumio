import type { VideoProvider } from "../types";

export const MAX_REFERENCE_VIDEOS = 5;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const MIN_VIDEO_DURATION = 2;
export const MAX_VIDEO_DURATION = 30;
export const VIDEO_ACCEPT_ATTR = "video/mp4,video/quicktime,.mp4,.mov";

export type VideoMediaType = "video/mp4" | "video/quicktime";

export interface ReferenceClipLimits {
  maxSeconds: number;
  totalSeconds?: number;
}

export const DEFAULT_CLIP_LIMITS: ReferenceClipLimits = { maxSeconds: MAX_VIDEO_DURATION };

export function referenceClipLimits(provider: VideoProvider): ReferenceClipLimits {
  return provider === "beatapi" ? { maxSeconds: 45, totalSeconds: 45 } : DEFAULT_CLIP_LIMITS;
}

export function clipLimitsLabel({ maxSeconds, totalSeconds }: ReferenceClipLimits): string {
  const range = `${MIN_VIDEO_DURATION}–${maxSeconds}s`;
  return totalSeconds === undefined ? range : `${range} each, ${totalSeconds}s total`;
}

export interface VideoAttachment {
  id: string;
  file: File;
  name: string;
  mediaType: VideoMediaType;
  // An object URL for the local preview; whoever drops the attachment must revoke it.
  preview: string;
  duration?: number;
}

export function detectVideoMediaType(file: File): VideoMediaType | null {
  const mime = file.type.trim().toLowerCase();
  if (mime === "video/mp4") return "video/mp4";
  if (mime === "video/quicktime") return "video/quicktime";
  // Browsers on some platforms leave `file.type` blank or generic for .mov/.mp4 files.
  if (mime === "" || mime === "application/octet-stream") {
    const lower = file.name.trim().toLowerCase();
    if (lower.endsWith(".mp4")) return "video/mp4";
    if (lower.endsWith(".mov")) return "video/quicktime";
  }
  return null;
}

// Returns the reason a video file can't be attached, or null when it can.
export function rejectVideoReason(file: File, current: number): string | null {
  const label = file.name || "That file";
  if (!detectVideoMediaType(file)) return `${label} isn't an MP4 or MOV video.`;
  if (file.size <= 0) return `${label} is empty.`;
  if (file.size > MAX_VIDEO_BYTES) return `${label} exceeds the 100 MB reference video limit.`;
  if (current >= MAX_REFERENCE_VIDEOS) return `You can attach up to ${MAX_REFERENCE_VIDEOS} reference videos per message.`;
  return null;
}

const PROBE_TIMEOUT_MS = 2000;

function probeDuration(url: string): Promise<number | undefined> {
  if (typeof document === "undefined") return Promise.resolve(undefined);
  const video = document.createElement("video");
  // jsdom doesn't decode media or fire loadedmetadata; bail out immediately so tests never hang.
  const isJsdom = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
  if (isJsdom && video.canPlayType("video/mp4") === "" && video.canPlayType("video/quicktime") === "") {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (duration: number | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("error", onErr);
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        // Ignore stubbed environments without a full HTMLMediaElement.load implementation.
      }
      resolve(duration);
    };
    const onMeta = () => {
      const d = video.duration;
      finish(Number.isFinite(d) && d > 0 ? d : undefined);
    };
    const onErr = () => finish(undefined);
    const timer = setTimeout(() => finish(undefined), PROBE_TIMEOUT_MS);

    video.preload = "metadata";
    video.muted = true;
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("error", onErr);
    video.src = url;
  });
}

export async function prepareVideo(file: File, maxSeconds = MAX_VIDEO_DURATION): Promise<VideoAttachment> {
  const mediaType = detectVideoMediaType(file);
  if (!mediaType) throw new Error(`${file.name || "That file"} isn't an MP4 or MOV video.`);
  if (file.size <= 0) throw new Error(`${file.name || "That file"} is empty.`);
  if (file.size > MAX_VIDEO_BYTES) throw new Error(`${file.name || "That file"} exceeds the 100 MB reference video limit.`);

  const preview = typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
  const duration = preview ? await probeDuration(preview) : undefined;
  if (duration !== undefined && (duration < MIN_VIDEO_DURATION || duration > maxSeconds)) {
    if (preview && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(preview);
    throw new Error(
      `${file.name || "That video"} is ${Math.round(duration)}s long. Reference videos must be between ${MIN_VIDEO_DURATION} and ${maxSeconds} seconds.`,
    );
  }

  return {
    id: crypto.randomUUID(),
    file,
    name: file.name || "reference.mp4",
    mediaType,
    preview,
    ...(duration !== undefined ? { duration } : {}),
  };
}
