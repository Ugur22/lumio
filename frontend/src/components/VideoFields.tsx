import { Description, Field, Label } from "@headlessui/react";
import { useProfiles } from "../hooks/useProfiles";
import {
  RESOLUTIONS_FOR,
  canShareVideoKey,
  defaultVideoModel,
  durationBoundsFor,
  isBeatapiWan,
  supportedRatio,
  videoModelsFor,
  videoRatiosFor,
  type ActiveVideoProvider,
  type VideoForm,
} from "../lib/videos";
import type { Profile, VideoModel, VideoProvider, VideoRatio, VideoResolution } from "../types";
import { CheckboxField, Select, TextField, focusRing } from "./ui";

interface Props {
  form: VideoForm;
  onChange: (form: VideoForm) => void;
  excludeProfileId?: string;
}

const SEEDANCE_NOTE = "Seedance 2.6 · generates clips from your chat's video prompts or animates generated pictures. Chat stays with your chat provider.";

const PROVIDER_COPY: Record<ActiveVideoProvider, { sharedLabel: string; videoOnly: string; audio: string }> = {
  modelark: {
    sharedLabel: "ModelArk key",
    videoOnly: "Your message goes straight to Seedance 2.6 at BytePlus. It generates videos only: describe the scene, motion, and sound you want each time, and optionally attach up to 5 MP4/MOV reference clips (2–30s).",
    audio: "Seedance 2.6 creates matching ambient sound, effects, and speech alongside the video.",
  },
  alibaba: {
    sharedLabel: "Alibaba Cloud key",
    videoOnly: "Your message goes straight to HappyWan / Wan 3.0 in Alibaba Cloud Model Studio (Frankfurt). Describe the scene, motion, and sound you want each time.",
    audio: "HappyWan and Wan 3.0 create matching ambient sound, effects, and speech alongside the video.",
  },
  beatapi: {
    sharedLabel: "BeatAPI key",
    videoOnly: "Your message goes straight to the video model you pick at BeatAPI. Describe the scene, motion, and sound you want each time, and optionally attach reference images or up to 5 MP4/MOV reference clips (2–45s each, 45s total).",
    audio: "The model creates matching ambient sound, effects, and speech alongside the video.",
  },
};

// Providers whose chat key has its own field; ModelArk can also reuse the Illustrations key.
const OWN_KEY_FIELDS = {
  alibaba: {
    field: "alibabaKey",
    label: "Alibaba Cloud API key",
    placeholder: "Paste your Frankfurt Model Studio API key",
    note: "Alibaba Cloud (Frankfurt) · HappyWan & Wan 3.0 generate clips from your chat's video prompts or animate generated pictures. Chat stays with your chat provider.",
  },
  beatapi: {
    field: "beatapiKey",
    label: "BeatAPI API key",
    placeholder: "Paste your BeatAPI API key",
    note: "BeatAPI · HappyWan, Wan 3.0 and Seedance generate clips from your chat's video prompts or animate generated pictures. Chat stays with your chat provider.",
  },
} as const;

function compatibleSharedKeys(profiles: Profile[], provider: ActiveVideoProvider, excludeProfileId?: string) {
  return profiles
    .filter((p) => p.id !== excludeProfileId && canShareVideoKey(p, provider))
    .map((p) => ({ value: p.id, label: `Use the key of ${p.name}` }));
}

export function VideoOnlyFields({ form, onChange, excludeProfileId }: Props) {
  const profiles = useProfiles().data?.profiles ?? [];
  const provider: ActiveVideoProvider = form.provider === "none" ? "modelark" : form.provider;
  const isAlibaba = provider === "alibaba";
  const copy = PROVIDER_COPY[provider];
  const sharedKeys = compatibleSharedKeys(profiles, provider, excludeProfileId);
  const sharing = sharedKeys.some((k) => k.value === form.keyFrom);
  const models = videoModelsFor(provider);
  const activeModel = models.some((m) => m.value === form.model) ? form.model : defaultVideoModel(provider);
  const activeModelInfo = models.find((m) => m.value === activeModel);
  const resolutions = RESOLUTIONS_FOR[activeModel];
  const { min, max } = durationBoundsFor(activeModel, provider);

  function selectModel(model: VideoModel) {
    const allowed = RESOLUTIONS_FOR[model];
    const resolution = allowed.includes(form.resolution) ? form.resolution : "720p";
    const bounds = durationBoundsFor(model, provider);
    const dur = Math.min(bounds.max, Math.max(bounds.min, Number(form.duration) || 5));
    onChange({ ...form, model, resolution, duration: String(dur) });
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <p className="text-[13px] text-muted sm:col-span-2">
        {copy.videoOnly}
      </p>
      {sharedKeys.length > 0 && (
        <Field className="flex flex-col gap-1 sm:col-span-2">
          <Label className="text-[13px] font-medium">{copy.sharedLabel}</Label>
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
        {activeModelInfo?.note && <Description className="text-[12px] text-muted">{activeModelInfo.note}</Description>}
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
          value={supportedRatio(activeModel, form.ratio, provider)}
          onChange={(value) => onChange({ ...form, ratio: value as VideoRatio })}
          options={videoRatiosFor(activeModel, provider)}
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
      {!isBeatapiWan(activeModel, provider) && (
        <CheckboxField
          className="sm:col-span-2"
          label="Generate synchronized audio"
          description={copy.audio}
          checked={form.audio}
          onChange={(value) => onChange({ ...form, audio: value })}
        />
      )}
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

const PROVIDER_TABS: { value: VideoProvider; label: string }[] = [
  { value: "none", label: "Off" },
  { value: "modelark", label: "ModelArk (Seedance)" },
  { value: "alibaba", label: "Alibaba (HappyWan)" },
  { value: "beatapi", label: "BeatAPI" },
];

interface ChatVideoProps extends Props {
  illustrateProvider: Profile["image_provider"];
  configured: boolean;
  alibabaConfigured: boolean;
  beatapiConfigured: boolean;
}

export function ChatVideoFields({ form, onChange, excludeProfileId, illustrateProvider, configured, alibabaConfigured, beatapiConfigured }: ChatVideoProps) {
  const illustrateUsesModelArk = illustrateProvider === "modelark";
  const illustrateUsesBeatapi = illustrateProvider === "beatapi";
  const profiles = useProfiles().data?.profiles ?? [];
  const activeProvider = form.provider === "none" ? null : form.provider;
  const sharedKeys = activeProvider ? compatibleSharedKeys(profiles, activeProvider, excludeProfileId) : [];
  const sharing = sharedKeys.some((k) => k.value === form.keyFrom);
  const models = activeProvider ? videoModelsFor(activeProvider) : [];
  const activeModel = activeProvider && models.some((m) => m.value === form.model) ? form.model : defaultVideoModel(form.provider);
  const activeModelInfo = models.find((m) => m.value === activeModel);
  const resolutions = RESOLUTIONS_FOR[activeModel];
  const { min, max } = durationBoundsFor(activeModel, activeProvider ?? undefined);
  const ownSaved: Record<ActiveVideoProvider, boolean> = { modelark: configured, alibaba: alibabaConfigured, beatapi: beatapiConfigured };
  const keyField = form.provider === "alibaba" || (form.provider === "beatapi" && !illustrateUsesBeatapi) ? OWN_KEY_FIELDS[form.provider] : null;

  function selectProvider(next: VideoProvider) {
    if (next === form.provider) return;
    if (next === "none") {
      onChange({ ...form, provider: "none", arkKey: "", alibabaKey: "", beatapiKey: "", keyFrom: "" });
      return;
    }
    const nextModels = videoModelsFor(next);
    // With video off, the form only holds a placeholder model, which BeatAPI happens to sell too.
    const unchosen = form.provider === "none" && form.model === defaultVideoModel("none");
    const model = !unchosen && nextModels.some((m) => m.value === form.model) ? form.model : defaultVideoModel(next);
    const resolution = RESOLUTIONS_FOR[model].includes(form.resolution) ? form.resolution : "720p";
    const bounds = durationBoundsFor(model, next);
    const duration = String(Math.min(bounds.max, Math.max(bounds.min, Number(form.duration) || 5)));
    const nextShared = compatibleSharedKeys(profiles, next, excludeProfileId);
    const hasOwn = ownSaved[next];
    const keyFrom = next === illustrateProvider ? "" : (!hasOwn && nextShared[0] ? nextShared[0].value : "");
    onChange({ ...form, provider: next, model, resolution, duration, arkKey: "", alibabaKey: "", beatapiKey: "", keyFrom });
  }

  function selectModel(model: VideoModel) {
    const allowed = RESOLUTIONS_FOR[model];
    const resolution = allowed.includes(form.resolution) ? form.resolution : "720p";
    const bounds = durationBoundsFor(model, activeProvider ?? undefined);
    const dur = Math.min(bounds.max, Math.max(bounds.min, Number(form.duration) || 5));
    onChange({ ...form, model, resolution, duration: String(dur) });
  }

  return (
    <>
      <div role="group" aria-label="Video provider" className="space-y-1.5">
        <p className="text-[13px] font-medium">Video generation</p>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-bg p-1 text-[12px]">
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

      {form.provider === "beatapi" && illustrateUsesBeatapi && (
        <p className="text-[12px] text-muted">Uses your BeatAPI API key from Illustrations. {OWN_KEY_FIELDS.beatapi.note}</p>
      )}

      {keyField && (
        <>
          {sharedKeys.length > 0 && (
            <Field className="flex flex-col gap-1">
              <Label className="text-[13px] font-medium">{activeProvider && PROVIDER_COPY[activeProvider].sharedLabel}</Label>
              <Select
                value={sharing ? form.keyFrom : ""}
                onChange={(value) => onChange({ ...form, keyFrom: value, [keyField.field]: "" })}
                options={[...sharedKeys, { value: "", label: "Use a separate key" }]}
              />
            </Field>
          )}
          {sharing && <p className="text-[12px] text-muted">{keyField.note}</p>}
          {!sharing && form.provider === "alibaba" && (
            <TextField
              label="Frankfurt workspace ID"
              required
              spellCheck={false}
              placeholder="e.g. ws-xxxx or paste https://<id>.eu-central-1.maas.aliyuncs.com"
              description="From your Alibaba Cloud Model Studio Frankfurt (eu-central-1) console."
              value={form.workspace}
              onChange={(e) => onChange({ ...form, workspace: e.target.value })}
            />
          )}
          {!sharing && (
            <TextField
              label={keyField.label}
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={activeProvider && ownSaved[activeProvider] ? "Saved · enter a new key to replace" : keyField.placeholder}
              value={form[keyField.field]}
              onChange={(e) => onChange({ ...form, [keyField.field]: e.target.value, keyFrom: "" })}
              description={keyField.note}
            />
          )}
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
              {activeModelInfo?.note && <Description className="text-[12px] text-muted">{activeModelInfo.note}</Description>}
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
                value={supportedRatio(activeModel, form.ratio, form.provider)}
                onChange={(value) => onChange({ ...form, ratio: value as VideoRatio })}
                options={videoRatiosFor(activeModel, form.provider)}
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
            {!isBeatapiWan(activeModel, form.provider) && (
              <CheckboxField
                className="sm:col-span-2"
                label="Generate synchronized audio"
                checked={form.audio}
                onChange={(value) => onChange({ ...form, audio: value })}
              />
            )}
          </div>
        </details>
      )}
    </>
  );
}
