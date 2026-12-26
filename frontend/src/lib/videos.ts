import type { NewProfileBody, Profile, VideoModel, VideoRatio, VideoResolution } from "../types";

export const SEEDANCE_FLASH_MODEL: VideoModel = "dreamina-seedance-2-6-flash-261215";
export const SEEDANCE_PRO_MODEL: VideoModel = "dreamina-seedance-2-6-261215";
export const SEEDANCE_25_FLASH_MODEL: VideoModel = "dreamina-seedance-2-5-flash-261115";
export const SEEDANCE_25_MODEL: VideoModel = "dreamina-seedance-2-5-260628";

export const VIDEO_MODELS: { value: VideoModel; label: string; shortLabel: string; note: string }[] = [
  { value: SEEDANCE_FLASH_MODEL, label: "Seedance 2.6 Flash", shortLabel: "2.6 Flash", note: "Faster & lower cost (480p–1080p)" },
  { value: SEEDANCE_PRO_MODEL, label: "Seedance 2.6", shortLabel: "2.6 Pro", note: "Highest quality (720p–1080p)" },
  { value: SEEDANCE_25_FLASH_MODEL, label: "Seedance 2.5 Flash", shortLabel: "2.5 Flash", note: "Fast 2.5 tier (480p–720p)" },
  { value: SEEDANCE_25_MODEL, label: "Seedance 2.5", shortLabel: "2.5", note: "Previous flagship (480p–1080p)" },
];

export const RESOLUTIONS_FOR: Record<VideoModel, VideoResolution[]> = {
  [SEEDANCE_FLASH_MODEL]: ["480p", "720p", "1080p"],
  [SEEDANCE_PRO_MODEL]: ["720p", "1080p"],
  [SEEDANCE_25_FLASH_MODEL]: ["480p", "720p"],
  [SEEDANCE_25_MODEL]: ["480p", "720p", "1080p"],
};

export const VIDEO_RATIOS: { value: VideoRatio; label: string }[] = [
  { value: "16:9", label: "Wide 16:9" },
  { value: "9:16", label: "Phone 9:16" },
  { value: "1:1", label: "Square 1:1" },
  { value: "4:3", label: "Classic 4:3" },
  { value: "3:4", label: "Vertical 3:4" },
  { value: "21:9", label: "Cinema 21:9" },
];

export const VIDEO_DURATIONS = [5, 10, 15] as const;
export const MIN_VIDEO_DURATION = 4;
export const MAX_VIDEO_DURATION = 30;

// Mirrors app/video.py conservative USD/sec estimates.
const RATES_PER_SEC: Record<string, number> = {
  [`${SEEDANCE_FLASH_MODEL}:480p`]: 0.04,
  [`${SEEDANCE_FLASH_MODEL}:720p`]: 0.09,
  [`${SEEDANCE_FLASH_MODEL}:1080p`]: 0.2,
  [`${SEEDANCE_PRO_MODEL}:720p`]: 0.244,
  [`${SEEDANCE_PRO_MODEL}:1080p`]: 0.602,
  [`${SEEDANCE_25_FLASH_MODEL}:480p`]: 0.068,
  [`${SEEDANCE_25_FLASH_MODEL}:720p`]: 0.152,
  [`${SEEDANCE_25_MODEL}:480p`]: 0.103,
  [`${SEEDANCE_25_MODEL}:720p`]: 0.231,
  [`${SEEDANCE_25_MODEL}:1080p`]: 0.569,
};

export function videoPrice(model: VideoModel, resolution: VideoResolution, duration: number): number | null {
  const rate = RATES_PER_SEC[`${model}:${resolution}`];
  if (rate === undefined || duration < MIN_VIDEO_DURATION || duration > MAX_VIDEO_DURATION) return null;
  return Math.round(rate * duration * 10000) / 10000;
}

export function videoModelName(model: string | null | undefined): string {
  if (model === SEEDANCE_FLASH_MODEL) return "Seedance 2.6 Flash";
  if (model === SEEDANCE_PRO_MODEL) return "Seedance 2.6";
  if (model === SEEDANCE_25_FLASH_MODEL) return "Seedance 2.5 Flash";
  if (model === SEEDANCE_25_MODEL) return "Seedance 2.5";
  return model ?? "Seedance 2.6";
}

export function videoAspectOf(ratio: string | null | undefined): string {
  const match = /^(\d+)\s*:\s*(\d+)$/.exec((ratio ?? "").trim());
  return match && Number(match[1]) && Number(match[2]) ? `${match[1]} / ${match[2]}` : "16 / 9";
}

export function videoForm(profile: Profile | null) {
  return {
    enabled: Boolean(profile?.video_only || profile?.video_provider === "modelark"),
    model: (profile?.video_model ?? SEEDANCE_FLASH_MODEL) as VideoModel,
    resolution: (profile?.video_resolution ?? "720p") as VideoResolution,
    ratio: (profile?.video_ratio ?? "16:9") as VideoRatio,
    duration: String(profile?.video_duration ?? 5),
    audio: profile?.video_audio ?? true,
    budget: String(profile?.image_budget ?? 0),
    confirm: profile?.image_confirm ?? true,
    keyFrom: profile?.video_key_profile ?? "",
    arkKey: "",
  };
}

export type VideoForm = ReturnType<typeof videoForm>;

export function videoBody(form: VideoForm) {
  const duration = Math.min(MAX_VIDEO_DURATION, Math.max(MIN_VIDEO_DURATION, Math.round(Number(form.duration) || 5)));
  const resolution = RESOLUTIONS_FOR[form.model].includes(form.resolution) ? form.resolution : "720p";
  return {
    video_provider: "modelark" as const,
    video_model: form.model,
    video_resolution: resolution,
    video_ratio: form.ratio,
    video_duration: duration,
    video_audio: form.audio,
    video_key_profile: form.keyFrom,
    image_budget: Number(form.budget) || 0,
    image_confirm: form.confirm,
  } satisfies Partial<NewProfileBody>;
}

export function chatVideoBody(form: VideoForm, reuseIllustrateArk: boolean) {
  if (!form.enabled) {
    return { video_provider: "none" as const, video_key_profile: "" } satisfies Partial<NewProfileBody>;
  }
  const duration = Math.min(MAX_VIDEO_DURATION, Math.max(MIN_VIDEO_DURATION, Math.round(Number(form.duration) || 5)));
  const resolution = RESOLUTIONS_FOR[form.model].includes(form.resolution) ? form.resolution : "720p";
  const keyFrom = reuseIllustrateArk ? "" : form.keyFrom;
  return {
    video_provider: "modelark" as const,
    video_model: form.model,
    video_resolution: resolution,
    video_ratio: form.ratio,
    video_duration: duration,
    video_audio: form.audio,
    video_key_profile: keyFrom,
    ...(!reuseIllustrateArk && !keyFrom && form.arkKey.trim() && { modelark_key: form.arkKey.trim() }),
  } satisfies Partial<NewProfileBody>;
}

export function videoChanged(form: VideoForm, profile: Profile): boolean {
  const wasEnabled = Boolean(profile.video_only || profile.video_provider === "modelark");
  if (form.enabled !== wasEnabled) return true;
  if (!form.enabled) return false;
  return (
    form.arkKey.trim() !== "" ||
    form.model !== (profile.video_model ?? SEEDANCE_FLASH_MODEL) ||
    form.resolution !== profile.video_resolution ||
    form.ratio !== profile.video_ratio ||
    Number(form.duration) !== profile.video_duration ||
    form.audio !== profile.video_audio ||
    form.keyFrom !== profile.video_key_profile ||
    (profile.video_only && (Number(form.budget) !== profile.image_budget || form.confirm !== profile.image_confirm))
  );
}
