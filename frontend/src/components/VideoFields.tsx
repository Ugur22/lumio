import { Field, Label } from "@headlessui/react";
import { useProfiles } from "../hooks/useProfiles";
import {
  RESOLUTIONS_FOR,
  VIDEO_RATIOS,
  defaultVideoModel,
  durationBoundsFor,
  effectiveVideoProvider,
  videoModelsFor,
  type VideoForm,
} from "../lib/videos";
import type { Profile, VideoModel, VideoProvider, VideoRatio, VideoResolution } from "../types";
import { CheckboxField, Select, TextField, focusRing } from "./ui";

interface Props {
  form: VideoForm;
  onChange: (form: VideoForm) => void;
  excludeProfileId?: string;
}

function compatibleSharedKeys(profiles: Profile[], provider: Exclude<VideoProvider, "none">, excludeProfileId?: string) {
  return profiles
    .filter(
      (p) =>
        p.id !== excludeProfileId &&
        (provider === "alibaba"
          ? p.video_only && effectiveVideoProvider(p) === "alibaba" && !p.video_key_profile
          : p.image_only || (p.video_only && effectiveVideoProvider(p) === "modelark" && !p.video_key_profile)),
    )
    .map((p) => ({ value: p.id, label: `Use the key of ${p.name}` }));
}

export function VideoOnlyFields({ form, onChange, excludeProfileId }: Props) {
  const profiles = useProfiles().data?.profiles ?? [];
  const provider: Exclude<VideoProvider, "none"> = form.provider === "alibaba" ? "alibaba" : "modelark";
  const isAlibaba = provider === "alibaba";
  const sharedKeys = compatibleSharedKeys(profiles, provider, excludeProfileId);
  const sharing = sharedKeys.some((k) => k.value === form.keyFrom);
  const models = videoModelsFor(provider);
  const activeModel = models.some((m) => m.value === form.model) ? form.model : defaultVideoModel(provider);
  const resolutions = RESOLUTIONS_FOR[activeModel];
  const { min, max } = durationBoundsFor(activeModel);

  function selectModel(model: VideoModel) {
    const allowed = RESOLUTIONS_FOR[model];
    const resolution = allowed.includes(form.resolution) ? form.resolution : "720p";
    const bounds = durationBoundsFor(model);
    const dur = Math.min(bounds.max, Math.max(bounds.min, Number(form.duration) || 5));
    onChange({ ...form, model, resolution, duration: String(dur) });
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-[13px] text-muted sm:col-span-2">
        {isAlibaba
          ? "Your message goes straight to HappyWan / Wan 3.0 in Alibaba Cloud Model Studio (Frankfurt). Describe the scene, motion, and sound you want each time."
          : "Your message goes straight to Seedance 2.6 at BytePlus. It generates videos only: describe the scene, motion, and sound you want each time, and optionally attach up to 5 MP4/MOV reference clips (2–30s)."}
      </p>
      {sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1 sm:col-span-2">
          <Label className="text-[13px] font-medium">{isAlibaba ? "Alibaba Cloud key" : "ModelArk key"}</Label>
          <Select
            value={sharing ? form.keyFrom : ""}
            onChange={(value) => onChange({ ...form, keyFrom: value })}
            options={[...sharedKeys, { value: "", label: "Use a separate key" }]}
          />
        </Field>
      )}
      {isAlibaba && !sharing && (
        <TextField
          fieldClassName="sm:col-span-2"
          label="Frankfurt workspace ID"
          required
          spellCheck={false}
          placeholder="e.g. ws-xxxx or paste https://<id>.eu-central-1.maas.aliyuncs.com"
          description="From your Alibaba Cloud Model Studio Frankfurt (eu-central-1) console."
          value={form.workspace}
          onChange={(e) => onChange({ ...form, workspace: e.target.value })}
        />
      )}
      <Field className="flex flex-col gap-1">
        <Label className="text-[13px] font-medium">Video model</Label>
        <Select
          value={activeModel}
          onChange={(value) => selectModel(value as VideoModel)}
          options={models.map((m) => ({ value: m.value, label: m.label }))}
        />
      </Field>
      <Field className="flex flex-col gap-1">
        <Label className="text-[13px] font-medium">Resolution</Label>
        <Select
          value={resolutions.includes(form.resolution) ? form.resolution : "720p"}
          onChange={(value) => onChange({ ...form, resolution: value as VideoResolution })}
          options={resolutions.map((r) => ({ value: r, label: r }))}
        />
      </Field>
      <Field className="flex flex-col gap-1">
        <Label className="text-[13px] font-medium">Aspect ratio</Label>
        <Select
          value={form.ratio}
          onChange={(value) => onChange({ ...form, ratio: value as VideoRatio })}
          options={VIDEO_RATIOS}
        />
      </Field>
      <TextField
        label="Duration (seconds)"
        type="number"
        min={min}
        max={max}
        step={1}
        required
        description={`${min}–${max} seconds per clip.`}
        value={form.duration}
        onChange={(e) => onChange({ ...form, duration: e.target.value })}
      />
      <TextField
        fieldClassName="sm:col-span-2"
        label="Video budget"
        type="number"
        min={0}
        step={1}
        required
        description="Videos per chat this session. Set to 0 for unlimited."
        value={form.budget}
        onChange={(e) => onChange({ ...form, budget: e.target.value })}
      />
      <CheckboxField
        className="sm:col-span-2"
        label="Generate synchronized audio"
        description={
          isAlibaba
            ? "HappyWan and Wan 3.0 create matching ambient sound, effects, and speech alongside the video."
            : "Seedance 2.6 creates matching ambient sound, effects, and speech alongside the video."
        }
        checked={form.audio}
        onChange={(value) => onChange({ ...form, audio: value })}
      />
      <CheckboxField
        className="sm:col-span-2"
        label="Ask before generating"
        description="Shows the estimated price and settings for each video and waits for your click."
        checked={form.confirm}
        onChange={(value) => onChange({ ...form, confirm: value })}
      />
    </div>
  );
}

const SEEDANCE_NOTE = "Seedance 2.6 · generates clips from your chat's video prompts or animates generated pictures. Chat stays with your chat provider.";
const ALIBABA_NOTE = "Alibaba Cloud (Frankfurt) · HappyWan & Wan 3.0 generate clips from your chat's video prompts or animate generated pictures. Chat stays with your chat provider.";

const PROVIDER_TABS: { value: VideoProvider; label: string }[] = [
  { value: "none", label: "Off" },
  { value: "modelark", label: "ModelArk (Seedance)" },
  { value: "alibaba", label: "Alibaba (HappyWan)" },
];

interface ChatVideoProps extends Props {
  illustrateUsesModelArk: boolean;
  configured: boolean;
  alibabaConfigured: boolean;
}

export function ChatVideoFields({ form, onChange, excludeProfileId, illustrateUsesModelArk, configured, alibabaConfigured }: ChatVideoProps) {
  const profiles = useProfiles().data?.profiles ?? [];
  const activeProvider = form.provider === "none" ? null : form.provider;
  const sharedKeys = activeProvider ? compatibleSharedKeys(profiles, activeProvider, excludeProfileId) : [];
  const sharing = sharedKeys.some((k) => k.value === form.keyFrom);
  const models = activeProvider ? videoModelsFor(activeProvider) : [];
  const activeModel = activeProvider && models.some((m) => m.value === form.model) ? form.model : defaultVideoModel(form.provider);
  const resolutions = RESOLUTIONS_FOR[activeModel];
  const { min, max } = durationBoundsFor(activeModel);

  function selectProvider(next: VideoProvider) {
    if (next === form.provider) return;
    if (next === "none") {
      onChange({ ...form, provider: "none", arkKey: "", alibabaKey: "", keyFrom: "" });
      return;
    }
    const nextModels = videoModelsFor(next);
    const model = nextModels.some((m) => m.value === form.model) ? form.model : defaultVideoModel(next);
    const resolution = RESOLUTIONS_FOR[model].includes(form.resolution) ? form.resolution : "720p";
    const bounds = durationBoundsFor(model);
    const duration = String(Math.min(bounds.max, Math.max(bounds.min, Number(form.duration) || 5)));
    const nextShared = compatibleSharedKeys(profiles, next, excludeProfileId);
    const hasOwn = next === "alibaba" ? alibabaConfigured : configured;
    const keyFrom = next === "modelark" && illustrateUsesModelArk ? "" : (!hasOwn && nextShared[0] ? nextShared[0].value : "");
    onChange({ ...form, provider: next, model, resolution, duration, arkKey: "", alibabaKey: "", keyFrom });
  }

  function selectModel(model: VideoModel) {
    const allowed = RESOLUTIONS_FOR[model];
    const resolution = allowed.includes(form.resolution) ? form.resolution : "720p";
    const bounds = durationBoundsFor(model);
    const dur = Math.min(bounds.max, Math.max(bounds.min, Number(form.duration) || 5));
    onChange({ ...form, model, resolution, duration: String(dur) });
  }

  return (
    <>
      <div role="group" aria-label="Video provider" className="space-y-1.5">
        <p className="text-[13px] font-medium">Video generation</p>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-bg p-1 text-[12px]">
          {PROVIDER_TABS.map((tab) => (
            <button
              type="button"
              key={tab.value}
              aria-pressed={form.provider === tab.value}
              className={`truncate rounded-lg px-2 py-2 font-medium text-muted hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft ${focusRing}`}
              onClick={() => selectProvider(tab.value)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {form.provider === "modelark" && illustrateUsesModelArk && (
        <p className="text-[12px] text-muted">Uses your ModelArk API key from Illustrations. {SEEDANCE_NOTE}</p>
      )}
      {form.provider === "modelark" && !illustrateUsesModelArk && sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1">
          <Label className="text-[13px] font-medium">Video ModelArk key</Label>
          <Select
            value={sharing ? form.keyFrom : ""}
            onChange={(value) => onChange({ ...form, keyFrom: value, arkKey: "" })}
            options={[...sharedKeys, { value: "", label: "Use a separate key" }]}
          />
        </Field>
      )}
      {form.provider === "modelark" && !illustrateUsesModelArk && sharing && (
        <p className="text-[12px] text-muted">{SEEDANCE_NOTE}</p>
      )}
      {form.provider === "modelark" && !illustrateUsesModelArk && !sharing && (
        <TextField
          label="Video ModelArk API key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={configured ? "Saved · enter a new key to replace" : "Paste your BytePlus API key"}
          value={form.arkKey}
          onChange={(e) => onChange({ ...form, arkKey: e.target.value, keyFrom: "" })}
          description={SEEDANCE_NOTE}
        />
      )}

      {form.provider === "alibaba" && sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1">
          <Label className="text-[13px] font-medium">Alibaba Cloud key</Label>
          <Select
            value={sharing ? form.keyFrom : ""}
            onChange={(value) => onChange({ ...form, keyFrom: value, alibabaKey: "" })}
            options={[...sharedKeys, { value: "", label: "Use a separate key" }]}
          />
        </Field>
      )}
      {form.provider === "alibaba" && sharing && (
        <p className="text-[12px] text-muted">{ALIBABA_NOTE}</p>
      )}
      {form.provider === "alibaba" && !sharing && (
        <>
          <TextField
            label="Frankfurt workspace ID"
            required
            spellCheck={false}
            placeholder="e.g. ws-xxxx or paste https://<id>.eu-central-1.maas.aliyuncs.com"
            description="From your Alibaba Cloud Model Studio Frankfurt (eu-central-1) console."
            value={form.workspace}
            onChange={(e) => onChange({ ...form, workspace: e.target.value })}
          />
          <TextField
            label="Alibaba Cloud API key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={alibabaConfigured ? "Saved · enter a new key to replace" : "Paste your Frankfurt Model Studio API key"}
            value={form.alibabaKey}
            onChange={(e) => onChange({ ...form, alibabaKey: e.target.value, keyFrom: "" })}
            description={ALIBABA_NOTE}
          />
        </>
      )}

      {activeProvider && (
        <details className="rounded-xl border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Videos</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field className="flex flex-col gap-1">
              <Label className="text-[13px] font-medium">Video model</Label>
              <Select
                value={activeModel}
                onChange={(value) => selectModel(value as VideoModel)}
                options={models.map((m) => ({ value: m.value, label: m.label }))}
              />
            </Field>
            <Field className="flex flex-col gap-1">
              <Label className="text-[13px] font-medium">Resolution</Label>
              <Select
                value={resolutions.includes(form.resolution) ? form.resolution : "720p"}
                onChange={(value) => onChange({ ...form, resolution: value as VideoResolution })}
                options={resolutions.map((r) => ({ value: r, label: r }))}
              />
            </Field>
            <Field className="flex flex-col gap-1">
              <Label className="text-[13px] font-medium">Aspect ratio</Label>
              <Select
                value={form.ratio}
                onChange={(value) => onChange({ ...form, ratio: value as VideoRatio })}
                options={VIDEO_RATIOS}
              />
            </Field>
            <TextField
              label="Duration (seconds)"
              type="number"
              min={min}
              max={max}
              step={1}
              required
              value={form.duration}
              onChange={(e) => onChange({ ...form, duration: e.target.value })}
            />
            <CheckboxField
              className="sm:col-span-2"
              label="Generate synchronized audio"
              checked={form.audio}
              onChange={(value) => onChange({ ...form, audio: value })}
            />
          </div>
        </details>
      )}
    </>
  );
}
