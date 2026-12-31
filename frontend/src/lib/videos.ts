import type { NewProfileBody, Profile, VideoModel, VideoProvider, VideoRatio, VideoResolution } from "../types";

export const SEEDANCE_FLASH_MODEL: VideoModel = "dreamina-seedance-2-6-flash-261215";
export const SEEDANCE_PRO_MODEL: VideoModel = "dreamina-seedance-2-6-261215";
export const SEEDANCE_25_FLASH_MODEL: VideoModel = "dreamina-seedance-2-5-flash-261115";
export const SEEDANCE_25_MODEL: VideoModel = "dreamina-seedance-2-5-260628";
export const HAPPYWAN_MODEL: VideoModel = "happywan";
export const HAPPYWAN_PRIME_MODEL: VideoModel = "happywan-prime";
export const WAN3_MODEL: VideoModel = "wan3.0-video";
export const WAN3_PRIME_MODEL: VideoModel = "wan3.0-video-prime";

export type ActiveVideoProvider = Exclude<VideoProvider, "none">;

export interface VideoModelInfo {
  value: VideoModel;
  provider: ActiveVideoProvider;
  label: string;
  shortLabel: string;
  note: string;
  minDuration: number;
  maxDuration: number;
}

export const VIDEO_MODELS: VideoModelInfo[] = [
  { value: SEEDANCE_FLASH_MODEL, provider: "modelark", label: "Seedance 2.6 Flash", shortLabel: "2.6 Flash", note: "Faster & lower cost (480p–1080p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_PRO_MODEL, provider: "modelark", label: "Seedance 2.6", shortLabel: "2.6 Pro", note: "Highest quality (720p–1080p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_25_FLASH_MODEL, provider: "modelark", label: "Seedance 2.5 Flash", shortLabel: "2.5 Flash", note: "Fast 2.5 tier (480p–720p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_25_MODEL, provider: "modelark", label: "Seedance 2.5", shortLabel: "2.5", note: "Previous flagship (480p–1080p)", minDuration: 4, maxDuration: 30 },
  { value: HAPPYWAN_MODEL, provider: "alibaba", label: "HappyWan", shortLabel: "HappyWan", note: "Multi-shot stories up to 45s (480p–1080p)", minDuration: 2, maxDuration: 45 },
  { value: HAPPYWAN_PRIME_MODEL, provider: "alibaba", label: "HappyWan Prime", shortLabel: "HappyWan Prime", note: "Accelerated HappyWan up to 45s (480p–1080p)", minDuration: 2, maxDuration: 45 },
  { value: WAN3_MODEL, provider: "alibaba", label: "Wan 3.0", shortLabel: "Wan 3.0", note: "All-in-one video model up to 30s (480p–1080p)", minDuration: 2, maxDuration: 30 },
  { value: WAN3_PRIME_MODEL, provider: "alibaba", label: "Wan 3.0 Prime", shortLabel: "Wan 3.0 Prime", note: "Accelerated Wan 3.0 up to 30s (480p–1080p)", minDuration: 2, maxDuration: 30 },
  // BeatAPI sells the same models, so these stay last: a lookup without a provider must find ModelArk or Alibaba first.
  { value: HAPPYWAN_MODEL, provider: "beatapi", label: "HappyWan", shortLabel: "HappyWan", note: "Multi-shot stories up to 45s (480p–1080p)", minDuration: 4, maxDuration: 45 },
  { value: HAPPYWAN_PRIME_MODEL, provider: "beatapi", label: "HappyWan Prime", shortLabel: "HappyWan Prime", note: "Faster turnaround up to 45s (480p–1080p)", minDuration: 4, maxDuration: 45 },
  { value: WAN3_MODEL, provider: "beatapi", label: "Wan 3.0", shortLabel: "Wan 3.0", note: "All-in-one video model up to 30s (480p–1080p)", minDuration: 2, maxDuration: 30 },
  { value: WAN3_PRIME_MODEL, provider: "beatapi", label: "Wan 3.0 Prime", shortLabel: "Wan 3.0 Prime", note: "Prime variant of Wan 3.0 up to 30s (480p–1080p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_FLASH_MODEL, provider: "beatapi", label: "Seedance 2.6 Flash", shortLabel: "Seedance 2.6 Flash", note: "Faster and lower cost up to 30s (480p–1080p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_PRO_MODEL, provider: "beatapi", label: "Seedance 2.6", shortLabel: "Seedance 2.6", note: "Newest Seedance up to 30s (720p–1080p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_25_FLASH_MODEL, provider: "beatapi", label: "Seedance 2.5 Flash", shortLabel: "Seedance 2.5 Flash", note: "Faster 2.5 tier up to 30s (480p–720p)", minDuration: 4, maxDuration: 30 },
  { value: SEEDANCE_25_MODEL, provider: "beatapi", label: "Seedance 2.5", shortLabel: "Seedance 2.5", note: "Previous Seedance up to 30s (480p–1080p)", minDuration: 4, maxDuration: 30 },
];

export const RESOLUTIONS_FOR: Record<VideoModel, VideoResolution[]> = {
  [SEEDANCE_FLASH_MODEL]: ["480p", "720p", "1080p"],
  [SEEDANCE_PRO_MODEL]: ["720p", "1080p"],
  [SEEDANCE_25_FLASH_MODEL]: ["480p", "720p"],
  [SEEDANCE_25_MODEL]: ["480p", "720p", "1080p"],
  [HAPPYWAN_MODEL]: ["480p", "720p", "1080p"],
  [HAPPYWAN_PRIME_MODEL]: ["480p", "720p", "1080p"],
  [WAN3_MODEL]: ["480p", "720p", "1080p"],
  [WAN3_PRIME_MODEL]: ["480p", "720p", "1080p"],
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
  [`${HAPPYWAN_MODEL}:480p`]: 0.05,
  [`${HAPPYWAN_MODEL}:720p`]: 0.1,
  [`${HAPPYWAN_MODEL}:1080p`]: 0.2,
  [`${HAPPYWAN_PRIME_MODEL}:480p`]: 0.07,
  [`${HAPPYWAN_PRIME_MODEL}:720p`]: 0.14,
  [`${HAPPYWAN_PRIME_MODEL}:1080p`]: 0.28,
  [`${WAN3_MODEL}:480p`]: 0.05,
  [`${WAN3_MODEL}:720p`]: 0.1,
  [`${WAN3_MODEL}:1080p`]: 0.2,
  [`${WAN3_PRIME_MODEL}:480p`]: 0.068,
  [`${WAN3_PRIME_MODEL}:720p`]: 0.14,
  [`${WAN3_PRIME_MODEL}:1080p`]: 0.28,
};

// Mirrors the BeatAPI rates in app/video_catalog.py, which explains them.
const BEATAPI_RATES_PER_SEC: Record<string, number> = {
  [`${HAPPYWAN_MODEL}:480p`]: 0.0353,
  [`${HAPPYWAN_MODEL}:720p`]: 0.0706,
  [`${HAPPYWAN_MODEL}:1080p`]: 0.1412,
  [`${HAPPYWAN_PRIME_MODEL}:480p`]: 0.0529,
  [`${HAPPYWAN_PRIME_MODEL}:720p`]: 0.1059,
  [`${HAPPYWAN_PRIME_MODEL}:1080p`]: 0.2118,
  [`${WAN3_MODEL}:480p`]: 0.0365,
  [`${WAN3_MODEL}:720p`]: 0.073,
  [`${WAN3_MODEL}:1080p`]: 0.146,
  [`${WAN3_PRIME_MODEL}:480p`]: 0.0544,
  [`${WAN3_PRIME_MODEL}:720p`]: 0.112,
  [`${WAN3_PRIME_MODEL}:1080p`]: 0.224,
  [`${SEEDANCE_FLASH_MODEL}:480p`]: 0.0394,
  [`${SEEDANCE_FLASH_MODEL}:720p`]: 0.0817,
  [`${SEEDANCE_FLASH_MODEL}:1080p`]: 0.1642,
  [`${SEEDANCE_PRO_MODEL}:720p`]: 0.1963,
  [`${SEEDANCE_PRO_MODEL}:1080p`]: 0.4847,
  [`${SEEDANCE_25_FLASH_MODEL}:480p`]: 0.0598,
  [`${SEEDANCE_25_FLASH_MODEL}:720p`]: 0.1285,
  [`${SEEDANCE_25_MODEL}:480p`]: 0.0969,
  [`${SEEDANCE_25_MODEL}:720p`]: 0.1955,
  [`${SEEDANCE_25_MODEL}:1080p`]: 0.4837,
};

// With reference footage, Seedance moves the whole request to a lower rate.
const BEATAPI_CLIP_OUTPUT_RATES: Record<string, number> = {
  ...BEATAPI_RATES_PER_SEC,
  [`${SEEDANCE_FLASH_MODEL}:480p`]: 0.0242,
  [`${SEEDANCE_FLASH_MODEL}:720p`]: 0.0486,
  [`${SEEDANCE_FLASH_MODEL}:1080p`]: 0.0975,
  [`${SEEDANCE_PRO_MODEL}:720p`]: 0.1179,
  [`${SEEDANCE_PRO_MODEL}:1080p`]: 0.2885,
  [`${SEEDANCE_25_FLASH_MODEL}:480p`]: 0.0363,
  [`${SEEDANCE_25_FLASH_MODEL}:720p`]: 0.078,
  [`${SEEDANCE_25_MODEL}:480p`]: 0.058,
  [`${SEEDANCE_25_MODEL}:720p`]: 0.117,
  [`${SEEDANCE_25_MODEL}:1080p`]: 0.2882,
};

// Reference footage is billed on top, for its full length, at the output rate; only HappyWan Prime has a lower one.
const BEATAPI_REFERENCE_RATES_PER_SEC: Record<string, number> = {
  ...BEATAPI_CLIP_OUTPUT_RATES,
  [`${HAPPYWAN_PRIME_MODEL}:480p`]: 0.0357,
  [`${HAPPYWAN_PRIME_MODEL}:720p`]: 0.0715,
  [`${HAPPYWAN_PRIME_MODEL}:1080p`]: 0.1429,
};

// BeatAPI's price list and docs disagree about Wan 3.0 Prime footage, so it costs at least this share of the output.
const BEATAPI_REFERENCE_MIN_SHARE: Partial<Record<VideoModel, number>> = { [WAN3_PRIME_MODEL]: 0.5 };

export function beatapiRates(model: VideoModel, resolution: VideoResolution, withClips: boolean): { output: number; reference: number } | null {
  const output = (withClips ? BEATAPI_CLIP_OUTPUT_RATES : BEATAPI_RATES_PER_SEC)[`${model}:${resolution}`];
  const reference = BEATAPI_REFERENCE_RATES_PER_SEC[`${model}:${resolution}`];
  return output === undefined || reference === undefined ? null : { output, reference };
}

// BeatAPI's Wan 3.0 has no 21:9 and no sound switch, and never takes its shape from the picture.
export function isBeatapiWan(model: VideoModel, provider?: VideoProvider): boolean {
  return provider === "beatapi" && (model === WAN3_MODEL || model === WAN3_PRIME_MODEL);
}

export function videoRatiosFor(model: VideoModel, provider?: VideoProvider) {
  return isBeatapiWan(model, provider) ? VIDEO_RATIOS.filter((r) => r.value !== "21:9") : VIDEO_RATIOS;
}

export function supportedRatio(model: VideoModel, ratio: VideoRatio, provider?: VideoProvider): VideoRatio {
  return videoRatiosFor(model, provider).some((r) => r.value === ratio) ? ratio : "16:9";
}

export function videoProviderOf(model: string | null | undefined): ActiveVideoProvider {
  return VIDEO_MODELS.find((m) => m.value === model)?.provider ?? "modelark";
}

export function videoModelsFor(provider: ActiveVideoProvider): VideoModelInfo[] {
  return VIDEO_MODELS.filter((m) => m.provider === provider);
}

export function defaultVideoModel(provider: VideoProvider): VideoModel {
  return provider === "alibaba" || provider === "beatapi" ? HAPPYWAN_MODEL : SEEDANCE_FLASH_MODEL;
}

export function durationBoundsFor(model: VideoModel, provider?: ActiveVideoProvider): { min: number; max: number } {
  const info = VIDEO_MODELS.find((m) => m.value === model && (!provider || m.provider === provider));
  return info ? { min: info.minDuration, max: info.maxDuration } : { min: MIN_VIDEO_DURATION, max: MAX_VIDEO_DURATION };
}

export function videoDurationsFor(model: VideoModel, current?: number, provider?: ActiveVideoProvider): number[] {
  const base = durationBoundsFor(model, provider).max >= 45 ? [5, 10, 15, 30, 45] : [5, 10, 15];
  if (current !== undefined && !base.includes(current)) {
    return [...base, current].sort((a, b) => a - b);
  }
  return base;
}

const isProvider = (value: VideoProvider): value is ActiveVideoProvider => value !== "none";

export function isVideoEnabled(profile: Pick<Profile, "video_only" | "video_provider"> | null | undefined): boolean {
  return Boolean(profile && (profile.video_only || isProvider(profile.video_provider)));
}

export function effectiveVideoProvider(profile: Pick<Profile, "video_only" | "video_provider" | "video_model"> | null | undefined): VideoProvider {
  if (!profile) return "none";
  if (isProvider(profile.video_provider)) return profile.video_provider;
  if (profile.video_only) return videoProviderOf(profile.video_model);
  return "none";
}

export function supportsVideoReferences(profile: Profile | null | undefined): boolean {
  const provider = effectiveVideoProvider(profile);
  return Boolean(profile && !profile.managed && (provider === "modelark" || provider === "beatapi"));
}

export function videoProviderLabel(provider: VideoProvider): string {
  if (provider === "beatapi") return "BeatAPI";
  return provider === "alibaba" ? "Alibaba (Frankfurt)" : "ModelArk";
}

// Whether a chat or video profile can borrow this profile's saved key for the provider.
export function canShareVideoKey(profile: Profile, provider: ActiveVideoProvider): boolean {
  if (provider === "modelark" && profile.image_only) return profile.image_provider === "modelark";
  return profile.video_only && effectiveVideoProvider(profile) === provider && !profile.video_key_profile;
}

// `referenceSeconds` is null when BeatAPI reference footage could not be measured; the price is then unknown too.
export function videoPrice(
  model: VideoModel, resolution: VideoResolution, duration: number, provider?: ActiveVideoProvider, referenceSeconds: number | null = 0,
): number | null {
  const beatapi = provider === "beatapi" ? beatapiRates(model, resolution, referenceSeconds !== 0) : null;
  const rate = provider === "beatapi" ? beatapi?.output : RATES_PER_SEC[`${model}:${resolution}`];
  const { min, max } = durationBoundsFor(model, provider);
  if (rate === undefined || duration < min || duration > max) return null;
  if (beatapi && referenceSeconds === null) return null;
  const output = rate * duration;
  const footage = beatapi && referenceSeconds
    ? Math.max(beatapi.reference * referenceSeconds, output * (BEATAPI_REFERENCE_MIN_SHARE[model] ?? 0))
    : 0;
  return Math.round((output + footage) * 10000) / 10000;
}

export function videoModelName(model: string | null | undefined): string {
  return VIDEO_MODELS.find((m) => m.value === model)?.label ?? model ?? "Seedance 2.6";
}

export function videoAspectOf(ratio: string | null | undefined): string {
  const match = /^(\d+)\s*:\s*(\d+)$/.exec((ratio ?? "").trim());
  return match && Number(match[1]) && Number(match[2]) ? `${match[1]} / ${match[2]}` : "16 / 9";
}

export function videoForm(profile: Profile | null, presetProvider?: ActiveVideoProvider) {
  const provider: VideoProvider = profile ? effectiveVideoProvider(profile) : (presetProvider ?? "none");
  const fallback = defaultVideoModel(provider);
  const valid = provider === "none" ? VIDEO_MODELS : videoModelsFor(provider);
  const model: VideoModel = profile?.video_model && valid.some((m) => m.value === profile.video_model) ? profile.video_model : fallback;
  return {
    provider,
    model,
    resolution: (profile?.video_resolution ?? "720p") as VideoResolution,
    ratio: (profile?.video_ratio ?? "16:9") as VideoRatio,
    duration: String(profile?.video_duration ?? 5),
    audio: profile?.video_audio ?? true,
    budget: String(profile?.image_budget ?? 0),
    confirm: profile?.image_confirm ?? true,
    keyFrom: profile?.video_key_profile ?? "",
    workspace: profile?.video_workspace ?? "",
    arkKey: "",
    alibabaKey: "",
    beatapiKey: "",
  };
}

export type VideoForm = ReturnType<typeof videoForm>;

function clampDuration(model: VideoModel, raw: string, provider: ActiveVideoProvider): number {
  const { min, max } = durationBoundsFor(model, provider);
  return Math.min(max, Math.max(min, Math.round(Number(raw) || 5)));
}

function videoParams(form: VideoForm, provider: ActiveVideoProvider) {
  const model = videoModelsFor(provider).some((m) => m.value === form.model) ? form.model : defaultVideoModel(provider);
  return {
    video_provider: provider,
    video_model: model,
    video_resolution: RESOLUTIONS_FOR[model].includes(form.resolution) ? form.resolution : ("720p" as const),
    video_ratio: supportedRatio(model, form.ratio, provider),
    video_duration: clampDuration(model, form.duration, provider),
    video_audio: form.audio,
    video_workspace: provider === "alibaba" ? form.workspace.trim() : "",
  };
}

export function videoBody(form: VideoForm) {
  return {
    ...videoParams(form, form.provider === "none" ? "modelark" : form.provider),
    video_key_profile: form.keyFrom,
    image_budget: Number(form.budget) || 0,
    image_confirm: form.confirm,
  } satisfies Partial<NewProfileBody>;
}

// `illustrateProvider`: when videos and pictures come from the same service, they share the key set under Illustrations.
export function chatVideoBody(form: VideoForm, illustrateProvider: Profile["image_provider"]) {
  if (form.provider === "none") {
    return { video_provider: "none" as const, video_key_profile: "", video_workspace: "" } satisfies Partial<NewProfileBody>;
  }
  const provider = form.provider;
  const reuse = provider === illustrateProvider;
  const keyFrom = reuse ? "" : form.keyFrom;
  return {
    ...videoParams(form, provider),
    video_key_profile: keyFrom,
    ...(provider === "modelark" && !reuse && !keyFrom && form.arkKey.trim() && { modelark_key: form.arkKey.trim() }),
    ...(provider === "alibaba" && !keyFrom && form.alibabaKey.trim() && { alibaba_key: form.alibabaKey.trim() }),
    ...(provider === "beatapi" && !reuse && !keyFrom && form.beatapiKey.trim() && { beatapi_key: form.beatapiKey.trim() }),
  } satisfies Partial<NewProfileBody>;
}

export function videoChanged(form: VideoForm, profile: Profile): boolean {
  const prevProvider = effectiveVideoProvider(profile);
  if (form.provider !== prevProvider) return true;
  if (form.provider === "none") return false;
  return (
    form.arkKey.trim() !== "" ||
    form.alibabaKey.trim() !== "" ||
    form.beatapiKey.trim() !== "" ||
    form.workspace.trim() !== (profile.video_workspace ?? "") ||
    form.model !== (profile.video_model ?? defaultVideoModel(form.provider)) ||
    form.resolution !== profile.video_resolution ||
    form.ratio !== profile.video_ratio ||
    Number(form.duration) !== profile.video_duration ||
    form.audio !== profile.video_audio ||
    form.keyFrom !== profile.video_key_profile ||
    (profile.video_only && (Number(form.budget) !== profile.image_budget || form.confirm !== profile.image_confirm))
  );
}
