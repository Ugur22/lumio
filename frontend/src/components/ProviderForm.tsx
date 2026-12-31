import { useEffect, useRef, useState, type FormEvent } from "react";
import { DialogTitle, Field, Label } from "@headlessui/react";
import { shouldAutoFetch } from "../lib/modelOptions";
import { useProfileActions, useProfiles } from "../hooks/useProfiles";
import { canShareImageKey, detectPreset, hostOf, illustrationBody, illustrationChanged, illustrationForm, keyLabel, PRESETS, presetById, presetName } from "../lib/providers";
import { canShareVideoKey, chatVideoBody, videoBody, videoChanged, videoForm, videoProviderLabel } from "../lib/videos";
import type { ModelsResult, Profile } from "../types";
import { CheckIcon, RefreshIcon, TrashIcon } from "./icons";
import { IllustrationFields, ImageOnlyFields } from "./IllustrationFields";
import { ChatVideoFields, VideoOnlyFields } from "./VideoFields";
import { ModelCombobox } from "./ModelCombobox";
import { Button, CheckboxField, ConfirmDialog, PressButton, Select, TextField, fieldClass } from "./ui";

type Notice = { kind: "ok" | "error"; text: string } | null;

const MIN_WINDOW = 1000;

// Label and placeholder of the key field on an images-only or videos-only profile.
const MEDIA_KEY_FIELDS = {
  modelark: ["ModelArk API key", "Paste your BytePlus API key"],
  alibaba: ["Alibaba Cloud API key", "Paste your Frankfurt Model Studio API key"],
  beatapi: ["BeatAPI API key", "Paste your BeatAPI API key"],
} as const;

export function ProviderForm({ profile, onDone }: { profile: Profile | null; onDone: () => void }) {
  const actions = useProfileActions();
  const editing = profile !== null;

  const [preset, setPreset] = useState(editing ? "" : "custom");
  const [name, setName] = useState(profile?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(profile?.base_url ?? "");
  const [model, setModel] = useState(profile?.model ?? "");
  const [needsKey, setNeedsKey] = useState(profile?.needs_key ?? true);
  const [vision, setVision] = useState(profile?.vision ?? false);
  const [images, setImages] = useState(() => illustrationForm(profile));
  const [video, setVideo] = useState(() => videoForm(profile));
  const { provider: imageProvider, arkKey, beatapiKey } = images;
  const imageOnly = profile?.image_only ?? presetById(preset)?.imageOnly ?? false;
  const videoOnly = profile?.video_only ?? presetById(preset)?.videoOnly ?? false;
  const mediaOnly = imageOnly || videoOnly;
  const [key, setKey] = useState("");
  const [replacingKey, setReplacingKey] = useState(false);
  const [catalog, setCatalog] = useState<ModelsResult>();
  const [contextWindow, setContextWindow] = useState(profile?.context_window?.toString() ?? "");
  // Sizes the provider reported per model; they only prefill, the typed value always wins.
  const windows = catalog?.context_windows ?? {};
  const [windowTouched, setWindowTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [keyCommitted, setKeyCommitted] = useState(false);
  const latestFetch = useRef<() => Promise<void>>(async () => undefined);
  const fetched = useRef("");
  const request = useRef(0);

  const hint = !editing && preset === "custom" ? detectPreset(key) : undefined;

  function resetCatalog() {
    request.current += 1;
    fetched.current = "";
    setCatalog(undefined);
  }

  function applyPreset(id: string) {
    setPreset(id);
    const p = presetById(id);
    if (!p) return;
    // Keep a name the user typed themselves; only replace blank or preset-derived ones.
    if (!name || PRESETS.some((x) => presetName(x) === name)) setName(p.id === "custom" ? "" : presetName(p));
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    setNeedsKey(p.needsKey);
    setVision(p.vision);
    setImages(illustrationForm(null, p.imageModel, p.imageOnly ? (p.imageProvider ?? "modelark") : "profile"));
    setVideo(videoForm(null, p.videoProvider));
    resetCatalog();
    setContextWindow("");
    setWindowTouched(false);
  }

  function chooseModel(value: string, reported = windows) {
    setModel(value);
    const known = reported[value.trim()];
    if (known && !windowTouched) setContextWindow(String(known));
  }

  const [confirmRemove, setConfirmRemove] = useState(false);

  // Which button's request is in flight, so only that one shows the spinner.
  const [pending, setPending] = useState<"save" | "fetch" | null>(null);

  async function run(action: () => Promise<void>, kind: "save" | "fetch" | null = null) {
    setBusy(true);
    setPending(kind);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setNotice({ kind: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const fetchModels = () => {
    const mine = ++request.current;
    return run(async () => {
      const res = await actions.models({
        profile_id: profile?.id,
        base_url: baseUrl.trim() || undefined,
        key: key.trim() || undefined,
        needs_key: needsKey,
      });
      if (mine !== request.current) return;
      setCatalog(res);
      const reported = res.context_windows ?? {};
      chooseModel(model, reported);
      setNotice({ kind: "ok", text: `Connected. ${res.models.length} models found.` });
    }, "fetch");
  };
  latestFetch.current = fetchModels;

  // Debounced, and keyed on what the request depends on so typing elsewhere never refires it.
  // The key only counts once its field was left, and a saved key is only used for the saved URL.
  const savedUrl = profile?.base_url;
  useEffect(() => {
    if (mediaOnly) return;
    if (!shouldAutoFetch({ baseUrl, needsKey, keyCommitted, saved: savedUrl === undefined ? null : { baseUrl: savedUrl } })) return;
    const signature = `${baseUrl.trim()}|${needsKey}|${keyCommitted}`;
    if (fetched.current === signature) return;
    const timer = setTimeout(() => {
      fetched.current = signature;
      void latestFetch.current();
    }, 700);
    return () => clearTimeout(timer);
  }, [baseUrl, needsKey, keyCommitted, savedUrl, mediaOnly]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const typedKey = mediaSharedKey ? "" : key.trim();
    setKey("");
    return run(async () => {
      const body = videoOnly
        ? { name: name.trim(), base_url: baseUrl.trim(), model: video.model, vision: false, ...videoBody(video) }
        : { name: name.trim(), base_url: baseUrl.trim(), model: model.trim(), vision, ...illustrationBody(images), ...(!imageOnly && chatVideoBody(video, imageProvider)) };
      // Editing sends null to clear a size; creating just leaves it out.
      if (profile) await actions.edit(profile.id, { ...body, context_window: windowValue, ...(typedKey && { key: typedKey }) });
      else await actions.create({ ...body, needs_key: needsKey, ...(imageOnly && { image_only: true }), ...(videoOnly && { video_only: true }), ...(windowValue !== null && { context_window: windowValue }), ...(typedKey && { key: typedKey }) });
      onDone();
    }, "save");
  }

  function onDelete() {
    setConfirmRemove(false);
    if (!profile) return;
    return run(async () => {
      await actions.remove(profile.id);
      onDone();
    });
  }

  const windowText = contextWindow.trim();
  const windowValue = windowText === "" ? null : Number(windowText);
  const windowValid = windowValue === null || (Number.isInteger(windowValue) && windowValue >= MIN_WINDOW);

  // Like the story bible: an unchanged provider has nothing to save.
  const changed =
    !profile ||
    key.trim() !== "" ||
    name.trim() !== profile.name ||
    baseUrl.trim() !== profile.base_url ||
    model.trim() !== profile.model ||
    vision !== profile.vision ||
    (videoOnly ? videoChanged(video, profile) : illustrationChanged(images, profile) || (!imageOnly && videoChanged(video, profile))) ||
    windowValue !== (profile.context_window ?? null);

  const profiles = useProfiles().data?.profiles ?? [];
  const sharedKey = profiles.some((p) => p.id !== profile?.id && p.id === images.keyFrom && canShareImageKey(p, imageProvider));
  const videoProvider = video.provider === "none" ? "modelark" : video.provider;
  const isAlibabaVideo = videoProvider === "alibaba";
  const videoSharedKey = profiles.some((p) => p.id !== profile?.id && p.id === video.keyFrom && canShareVideoKey(p, videoProvider));
  const borrowers = profiles.filter((p) => profile && ((p.image_provider !== "profile" && p.image_key_profile === profile.id) || p.video_key_profile === profile.id)).map((p) => p.name);
  // Only a key borrowed for the same service hides this profile's own one.
  const borrows = (service: "modelark" | "alibaba" | "beatapi") =>
    Boolean((profile?.image_provider === service && profile.image_key_profile) || (profile?.video_provider === service && profile.video_key_profile));
  const ownArkSaved = Boolean(profile?.modelark_configured && !borrows("modelark"));
  const ownAlibabaSaved = Boolean(profile?.alibaba_configured && !borrows("alibaba"));
  const ownBeatapiSaved = Boolean(profile?.beatapi_configured && !borrows("beatapi"));
  // A media-only profile that uses another profile's key has no key field of its own.
  const mediaSharedKey = (videoOnly && videoSharedKey) || (imageOnly && sharedKey);
  const savedKeyBorrowed = Boolean((videoOnly && profile?.video_key_profile) || (imageOnly && profile?.image_key_profile));
  const workspaceReady = !isAlibabaVideo || videoSharedKey || Boolean(video.workspace.trim());
  const imageKeyReady =
    imageProvider === "profile" ||
    sharedKey ||
    (imageOnly
      ? Boolean(key.trim()) || Boolean(profile?.configured && !profile.image_key_profile)
      : imageProvider === "beatapi" ? Boolean(beatapiKey.trim()) || ownBeatapiSaved : Boolean(arkKey.trim()) || ownArkSaved);
  const chatVideoReady =
    video.provider === "none"
      ? true
      : isAlibabaVideo
        ? workspaceReady && (videoSharedKey || Boolean(video.alibabaKey.trim()) || ownAlibabaSaved)
        : videoProvider === "beatapi"
          ? imageProvider === "beatapi" || videoSharedKey || Boolean(video.beatapiKey.trim()) || ownBeatapiSaved
          : imageProvider === "modelark" || videoSharedKey || Boolean(video.arkKey.trim()) || ownArkSaved;
  const arkReady = videoOnly ? (workspaceReady && (videoSharedKey || Boolean(key.trim()) || Boolean(profile?.configured && !profile.video_key_profile))) : (imageKeyReady && chatVideoReady);
  const canSave = arkReady && !busy && changed && windowValid && name.trim() && baseUrl.trim() && model.trim() && (editing || !needsKey || mediaSharedKey || key.trim());
  const [mediaKeyLabel, mediaKeyPlaceholder] = MEDIA_KEY_FIELDS[videoOnly ? videoProvider : imageProvider === "beatapi" ? "beatapi" : "modelark"];
  // Which key borrowers lose: an Alibaba or BeatAPI video profile only ever lends a video key.
  const lentKey = imageOnly && imageProvider === "beatapi" ? "BeatAPI key to make pictures"
    : videoOnly && videoProvider !== "modelark" ? `${videoProviderLabel(videoProvider)} key to make videos` : "ModelArk key to make pictures";

  return (
    <>
      <form onSubmit={onSubmit} className="flex flex-col gap-3.5 p-5">
        <DialogTitle as="h2" className="font-display text-lg font-semibold">
          {editing ? `Edit ${profile.name}` : "Add provider"}
        </DialogTitle>

        {!editing && (
          <Field className="flex flex-col gap-1.5">
            <Label className="text-[13px] font-medium">Provider</Label>
            <Select
              value={preset}
              onChange={applyPreset}
              options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
            />
          </Field>
        )}

        <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} />

        {!mediaOnly && <TextField
          label="Base URL"
          value={baseUrl}
          onChange={(e) => {
            resetCatalog();
            setBaseUrl(e.target.value);
          }}
          placeholder="https://api.example.com/v1"
          inputMode="url"
          spellCheck={false}
          description={baseUrl.trim() && `Your key is sent to ${hostOf(baseUrl.trim())}.`}
        />}

        {needsKey && !mediaSharedKey && profile?.configured && !savedKeyBorrowed && !replacingKey && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">{mediaOnly ? mediaKeyLabel : "API key"}</span>
            <div className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-2.5">
              <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-note-bar" />
              <span className="min-w-0 flex-1 truncate">{keyLabel(profile)}</span>
              <Button onClick={() => setReplacingKey(true)}>Replace</Button>
            </div>
          </div>
        )}

        {needsKey && !mediaSharedKey && !(profile?.configured && !savedKeyBorrowed && !replacingKey) && (
          <TextField
            label={mediaOnly ? mediaKeyLabel : "API key"}
            type="password"
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setKeyCommitted(false);
            }}
            onBlur={() => setKeyCommitted(key.trim() !== "")}
            autoComplete="off"
            spellCheck={false}
            placeholder={mediaOnly ? mediaKeyPlaceholder : "Paste your API key"}
            description="Stored by the server. It is never sent back to the browser."
          >
            {replacingKey && (
              <Button
                variant="link"
                onClick={() => {
                  setKey("");
                  setKeyCommitted(false);
                  setReplacingKey(false);
                }}
                className="self-start"
              >
                Keep the saved key
              </Button>
            )}
            {hint && (
              <Button variant="link" onClick={() => applyPreset(hint.id)} className="self-start">
                Looks like a {hint.label} key — use that preset
              </Button>
            )}
          </TextField>
        )}

        {imageOnly ? (
          <>
            <ImageOnlyFields form={images} onChange={setImages} excludeProfileId={profile?.id} />
            {notice && <p role="alert" className="text-warn-bar">{notice.text}</p>}
          </>
        ) : videoOnly ? (
          <>
            <VideoOnlyFields form={video} onChange={setVideo} excludeProfileId={profile?.id} />
            {notice && <p role="alert" className="text-warn-bar">{notice.text}</p>}
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium">Model</span>
                <Button
                  variant="secondary"
                  disabled={busy || !baseUrl.trim()}
                  onClick={fetchModels}
                  aria-busy={pending === "fetch" || undefined}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[13px] leading-none"
                >
                  <RefreshIcon width={14} height={14} aria-hidden="true" className={pending === "fetch" ? "motion-safe:animate-spin" : undefined} />
                  {pending === "fetch" ? "Refreshing…" : "Refresh"}
                </Button>
              </div>
              <ModelCombobox key={baseUrl} value={model} models={catalog?.models ?? []} prices={catalog?.prices} onChange={chooseModel} className={fieldClass} />
              {/* Always rendered, one line tall, so the result of a fetch doesn't resize the dialog. */}
              <p
                role={notice?.kind === "error" ? "alert" : "status"}
                className={`min-h-6 leading-6 ${notice?.kind === "error" ? "text-warn-bar" : "text-note-bar"}`}
              >
                {notice?.text}
              </p>
            </div>

            <TextField
              label="Context window (tokens, optional)"
              type="number"
              inputMode="numeric"
              min={MIN_WINDOW}
              step={1}
              value={contextWindow}
              onChange={(e) => {
                setContextWindow(e.target.value);
                setWindowTouched(true);
              }}
              placeholder="e.g. 128000"
              description="How much text the model can read at once. Lets Lumio show how full the context is. Some providers report it when you fetch models."
              error={!windowValid && `Use a whole number of at least ${MIN_WINDOW.toLocaleString()}, or leave it blank.`}
            />

            <IllustrationFields name={name} venice={hostOf(baseUrl.trim()) === "api.venice.ai"} configured={ownArkSaved} beatapiConfigured={ownBeatapiSaved} form={images} onChange={setImages}
              error={notice?.kind === "error" && notice.text.startsWith("Image model") ? notice.text : undefined} />

            <ChatVideoFields form={video} onChange={setVideo} excludeProfileId={profile?.id}
              illustrateProvider={imageProvider} configured={ownArkSaved} alibabaConfigured={ownAlibabaSaved} beatapiConfigured={ownBeatapiSaved} />

            <CheckboxField
              label="Can read images"
              description="Turn on only if this model accepts image input (such as Grok, GPT-4o or LLaVA). Otherwise attaching images stays off."
              checked={vision}
              onChange={setVision}
            />
          </>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {editing && (
            <Button variant="danger" disabled={busy} onClick={() => setConfirmRemove(true)}>
              <TrashIcon width={16} height={16} />
              Remove
            </Button>
          )}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="secondary" onClick={onDone}>
              Cancel
            </Button>
            <PressButton type="submit" disabled={!canSave && pending !== "save"} loading={pending === "save"} hover={1.02} press={0.97} variant="primary">
              {pending !== "save" && <CheckIcon width={16} height={16} />}
              {editing ? "Save changes" : "Save"}
            </PressButton>
          </div>
        </div>
      </form>
      <ConfirmDialog
        open={confirmRemove}
        title={`Remove ${profile?.name ?? "provider"}?`}
        description={`This also deletes its saved API keys from ${profile?.key_store === "file" ? "the server" : "your keychain"}.${borrowers.length ? ` ${borrowers.join(" and ")} will need another ${lentKey}.` : ""}`}
        confirmLabel="Remove"
        danger
        onConfirm={onDelete}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
