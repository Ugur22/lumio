import { Field, Label } from "@headlessui/react";
import { useProfiles } from "../hooks/useProfiles";
import {
  MAX_VIDEO_DURATION,
  MIN_VIDEO_DURATION,
  RESOLUTIONS_FOR,
  VIDEO_MODELS,
  VIDEO_RATIOS,
  type VideoForm,
} from "../lib/videos";
import type { VideoModel, VideoRatio, VideoResolution } from "../types";
import { CheckboxField, Select, TextField, focusRing } from "./ui";

interface Props {
  form: VideoForm;
  onChange: (form: VideoForm) => void;
  excludeProfileId?: string;
}

export function VideoOnlyFields({ form, onChange, excludeProfileId }: Props) {
  const profiles = useProfiles().data?.profiles ?? [];
  const sharedKeys = profiles
    .filter((p) => p.id !== excludeProfileId && (p.image_only || (p.video_only && !p.video_key_profile)))
    .map((p) => ({ value: p.id, label: `Use the key of ${p.name}` }));
  const sharing = sharedKeys.some((k) => k.value === form.keyFrom);
  const resolutions = RESOLUTIONS_FOR[form.model];

  function selectModel(model: VideoModel) {
    const allowed = RESOLUTIONS_FOR[model];
    const resolution = allowed.includes(form.resolution) ? form.resolution : "720p";
    onChange({ ...form, model, resolution });
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-[13px] text-muted sm:col-span-2">
        Your message goes straight to Seedance 2.6 at BytePlus. It generates videos only: describe the scene, motion, and
        sound you want each time.
      </p>
      {sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1 sm:col-span-2">
          <Label className="text-[13px] font-medium">ModelArk key</Label>
          <Select
            value={sharing ? form.keyFrom : ""}
            onChange={(value) => onChange({ ...form, keyFrom: value })}
            options={[...sharedKeys, { value: "", label: "Use a separate key" }]}
          />
        </Field>
      )}
      <Field className="flex flex-col gap-1">
        <Label className="text-[13px] font-medium">Video model</Label>
        <Select
          value={form.model}
          onChange={(value) => selectModel(value as VideoModel)}
          options={VIDEO_MODELS.map((m) => ({ value: m.value, label: m.label }))}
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
        min={MIN_VIDEO_DURATION}
        max={MAX_VIDEO_DURATION}
        step={1}
        required
        description={`${MIN_VIDEO_DURATION}–${MAX_VIDEO_DURATION} seconds per clip.`}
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
        description="Seedance 2.6 creates matching ambient sound, effects, and speech alongside the video."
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

interface ChatVideoProps extends Props {
  illustrateUsesModelArk: boolean;
  configured: boolean;
}

export function ChatVideoFields({ form, onChange, excludeProfileId, illustrateUsesModelArk, configured }: ChatVideoProps) {
  const profiles = useProfiles().data?.profiles ?? [];
  const sharedKeys = profiles
    .filter((p) => p.id !== excludeProfileId && (p.image_only || (p.video_only && !p.video_key_profile)))
    .map((p) => ({ value: p.id, label: `Use the key of ${p.name}` }));
  const sharing = sharedKeys.some((k) => k.value === form.keyFrom);
  const resolutions = RESOLUTIONS_FOR[form.model];

  function toggle(enabled: boolean) {
    if (enabled === form.enabled) return;
    const keyFrom = enabled && !illustrateUsesModelArk && !configured && !form.keyFrom ? (sharedKeys[0]?.value ?? "") : form.keyFrom;
    onChange({ ...form, enabled, arkKey: "", keyFrom });
  }

  function selectModel(model: VideoModel) {
    const allowed = RESOLUTIONS_FOR[model];
    const resolution = allowed.includes(form.resolution) ? form.resolution : "720p";
    onChange({ ...form, model, resolution });
  }

  return (
    <>
      <div role="group" aria-label="Video provider" className="space-y-1.5">
        <p className="text-[13px] font-medium">Video generation</p>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1 text-[13px]">
          {["Off", "ModelArk (Seedance)"].map((label, index) => (
            <button
              type="button"
              key={label}
              aria-pressed={form.enabled === (index === 1)}
              className={`truncate rounded-lg px-2 py-2 font-medium text-muted hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft ${focusRing}`}
              onClick={() => toggle(index === 1)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {form.enabled && illustrateUsesModelArk && (
        <p className="text-[12px] text-muted">Uses your ModelArk API key from Illustrations. {SEEDANCE_NOTE}</p>
      )}
      {form.enabled && !illustrateUsesModelArk && sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1">
          <Label className="text-[13px] font-medium">Video ModelArk key</Label>
          <Select
            value={sharing ? form.keyFrom : ""}
            onChange={(value) => onChange({ ...form, keyFrom: value, arkKey: "" })}
            options={[...sharedKeys, { value: "", label: "Use a separate key" }]}
          />
        </Field>
      )}
      {form.enabled && !illustrateUsesModelArk && sharing && (
        <p className="text-[12px] text-muted">{SEEDANCE_NOTE}</p>
      )}
      {form.enabled && !illustrateUsesModelArk && !sharing && (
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
      {form.enabled && (
        <details className="rounded-xl border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Videos</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field className="flex flex-col gap-1">
              <Label className="text-[13px] font-medium">Video model</Label>
              <Select
                value={form.model}
                onChange={(value) => selectModel(value as VideoModel)}
                options={VIDEO_MODELS.map((m) => ({ value: m.value, label: m.label }))}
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
              min={MIN_VIDEO_DURATION}
              max={MAX_VIDEO_DURATION}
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
