import { useEffect, useRef, useState, type FormEvent } from "react";
import { DialogTitle, Field, Label } from "@headlessui/react";
import { shouldAutoFetch } from "../lib/modelOptions";
import { useProfileActions, useProfiles } from "../hooks/useProfiles";
import { useTrial } from "../hooks/useTrial";
import { useWebKeyActions, useWebStatus } from "../hooks/useWebSearch";
import { formatTokens } from "../lib/context";
import { detectPreset, hostOf, PRESETS, presetById, profileLabel } from "../lib/providers";
import { bannerText, trialActive, trialBanner, TRIAL_LOCKED } from "../lib/trial";
import type { KeyStore, ModelsResult, Profile } from "../types";
import { CheckIcon, PlusIcon, RefreshIcon, TrashIcon } from "./icons";
import { ModelCombobox } from "./ModelCombobox";
import { Button, CheckboxField, ConfirmDialog, Modal, PressButton, Select, TextField, TextInput, fieldClass, focusRing } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
}

type View = { kind: "list" } | { kind: "form"; profile: Profile | null };
type Notice = { kind: "ok" | "error"; text: string } | null;

const MIN_WINDOW = 1000;
const sizes: Profile["image_size"][] = ["auto", "256x256", "512x512", "1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"];
const options = (values: string[]) => values.map((value) => ({ value, label: value }));

function keyHome(store: KeyStore): string {
  return store === "file" ? "saved on the server" : "in keychain";
}

function keyLabel(p: Profile): string {
  if (!p.needs_key) return "No key needed";
  if (!p.configured) return "No key";
  const tail = p.last4 ? ` ending in ${p.last4}` : "";
  return p.source === "env" ? `Key from .env${tail}` : `Key ${keyHome(p.key_store)}${tail}`;
}

export function ProvidersDialog({ open, onClose }: Props) {
  const [view, setView] = useState<View>({ kind: "list" });

  function close() {
    setView({ kind: "list" });
    onClose();
  }

  return (
    <Modal open={open} onClose={close} className="w-[min(92vw,30rem)]">
      {view.kind === "list" ? (
        <ProfileListView onAdd={() => setView({ kind: "form", profile: null })} onEdit={(p) => setView({ kind: "form", profile: p })} onClose={close} />
      ) : (
        // Keyed so switching between profiles never carries a typed key over.
        <ProfileForm key={view.profile?.id ?? "new"} profile={view.profile} onDone={() => setView({ kind: "list" })} />
      )}
    </Modal>
  );
}

interface ListProps {
  onAdd: () => void;
  onEdit: (p: Profile) => void;
  onClose: () => void;
}

function ProfileListView({ onAdd, onEdit, onClose }: ListProps) {
  const { data, isPending, error } = useProfiles();
  const actions = useProfileActions();
  const trial = useTrial().data;
  // The server refuses new providers, model lists and a web key while the trial runs; say so up front.
  const locked = trialActive(trial);
  const banner = trialBanner(trial);
  const [failure, setFailure] = useState<string | null>(null);

  async function activate(id: string) {
    setFailure(null);
    try {
      await actions.activate(id);
    } catch (err) {
      setFailure((err as Error).message);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-5">
      <DialogTitle as="h2" className="font-display text-lg font-semibold">
        Providers
      </DialogTitle>
      {isPending && <p className="text-muted">Loading…</p>}
      {error && <p role="alert" className="text-warn-bar">{error.message}</p>}
      {data && data.profiles.length === 0 && (
        <p className="text-muted">No provider yet. Add one to start chatting.</p>
      )}
      <ul className="flex flex-col gap-2">
        {data?.profiles.map((p) => (
          <li key={p.id} className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-2.5">
            <input
              type="radio"
              name="default-provider"
              aria-label={`Use ${p.name} as default for new chats`}
              checked={data.active === p.id}
              onChange={() => activate(p.id)}
              className={`accent-[var(--accent)] ${focusRing}`}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{profileLabel(p)}</div>
              <div className="truncate text-[12px] text-muted">
                {p.managed ? (
                  <>
                    {p.model} · {banner ? bannerText(banner) : "Included with your account"}
                  </>
                ) : (
                  <>
                    {hostOf(p.base_url)} · {p.model} · {keyLabel(p)}
                    {p.context_window ? ` · ${formatTokens(p.context_window)} context` : ""}
                  </>
                )}
              </div>
              {p.image_model && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span>{p.image_size}</span>
                  {p.image_size.includes("1792") && <span className="rounded bg-warn-bg px-1.5 py-0.5 text-warn-bar">2K · higher cost</span>}
                </div>
              )}
              {p.image_warning && <p role="alert" className="mt-1 text-xs text-warn-bar">{p.image_warning}</p>}
            </div>
            {/* Read-only: the server owns the trial provider's settings and key. */}
            {!p.managed && <Button onClick={() => onEdit(p)}>Edit</Button>}
          </li>
        ))}
      </ul>
      {failure && <p role="alert" className="text-warn-bar">{failure}</p>}
      <WebSearchSection locked={locked} />
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <PressButton
            type="button"
            onClick={onAdd}
            disabled={locked}
            aria-describedby={locked ? "add-provider-locked" : undefined}
            hover={1.02}
            press={0.97}
            variant="primary"
          >
            <PlusIcon width={16} height={16} />
            Add provider
          </PressButton>
          <Button onClick={onClose} className="ml-auto">
            Close
          </Button>
        </div>
        {locked && (
          <p id="add-provider-locked" className="text-[12px] text-muted">
            {TRIAL_LOCKED}
          </p>
        )}
      </div>
    </div>
  );
}

function WebSearchSection({ locked }: { locked: boolean }) {
  const { data } = useWebStatus();
  const actions = useWebKeyActions();
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (err) {
      setFailure((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const typed = key.trim();
    if (!typed || locked) return;
    // Cleared before the request settles so the secret never lingers in the DOM or state.
    setKey("");
    return run(async () => {
      await actions.save(typed);
      setReplacing(false);
    });
  }

  const showForm = data !== undefined && (!data.configured || replacing || locked);

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-4">
      <h3 className="text-[13px] font-medium">Web search</h3>
      {data?.configured && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-2.5">
          <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-note-bar" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">Tavily</div>
            <div className="truncate text-[12px] text-muted">
              Key {keyHome(data.key_store)}{data.last4 ? ` ending in ${data.last4}` : ""}
            </div>
          </div>
          <Button disabled={locked} onClick={() => setReplacing((on) => !on)}>{replacing ? "Cancel" : "Replace"}</Button>
          <Button variant="danger" disabled={busy || locked} onClick={() => run(actions.remove)}>
            <TrashIcon width={16} height={16} />
            Remove
          </Button>
        </div>
      )}
      {locked && (
        <p id="web-key-locked" className="text-[12px] text-muted">
          Web search is not part of the free trial. You can add a Tavily key when it ends.
        </p>
      )}
      {data && !data.configured && !locked && (
        <p className="text-[12px] text-muted">No Tavily key. The Web toggle needs one; pasted links work without it.</p>
      )}
      {showForm && (
        <form onSubmit={onSubmit} className="flex items-center gap-2">
          <TextInput
            type="password"
            aria-label="Tavily API key"
            disabled={locked}
            aria-describedby={locked ? "web-key-locked" : undefined}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your Tavily API key"
            className="min-w-0 flex-1"
          />
          <PressButton type="submit" disabled={busy || locked || !key.trim()} hover={1.02} press={0.97} variant="secondary">
            Save
          </PressButton>
        </form>
      )}
      {failure && <p role="alert" className="text-warn-bar">{failure}</p>}
    </div>
  );
}

function ProfileForm({ profile, onDone }: { profile: Profile | null; onDone: () => void }) {
  const actions = useProfileActions();
  const editing = profile !== null;

  const [preset, setPreset] = useState(editing ? "" : "custom");
  const [name, setName] = useState(profile?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(profile?.base_url ?? "");
  const [model, setModel] = useState(profile?.model ?? "");
  const [needsKey, setNeedsKey] = useState(profile?.needs_key ?? true);
  const [vision, setVision] = useState(profile?.vision ?? false);
  const [size, setSize] = useState<Profile["image_size"]>(profile?.image_size ?? "1024x1024");
  const [moderation, setModeration] = useState<Profile["image_moderation"]>(profile?.image_moderation ?? "low");
  const [budget, setBudget] = useState(String(profile?.image_budget ?? 0));
  const [imageModel, setImageModel] = useState(profile?.image_model ?? "");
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
    if (!name || PRESETS.some((x) => x.label === name)) setName(p.id === "custom" ? "" : p.label);
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    setNeedsKey(p.needsKey);
    setVision(p.vision);
    setImageModel(p.imageModel ?? "");
    setSize("1024x1024");
    setModeration("low");
    setBudget("0");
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
    if (!shouldAutoFetch({ baseUrl, needsKey, keyCommitted, saved: savedUrl === undefined ? null : { baseUrl: savedUrl } })) return;
    const signature = `${baseUrl.trim()}|${needsKey}|${keyCommitted}`;
    if (fetched.current === signature) return;
    const timer = setTimeout(() => {
      fetched.current = signature;
      void latestFetch.current();
    }, 700);
    return () => clearTimeout(timer);
  }, [baseUrl, needsKey, keyCommitted, savedUrl]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const typedKey = key.trim();
    // Cleared before the request settles so the secret never lingers in the DOM or state.
    setKey("");
    return run(async () => {
      const body = {
        name: name.trim(), base_url: baseUrl.trim(), model: model.trim(), vision, image_model: imageModel.trim() || null,
        ...(imageModel.trim() && { image_size: size, image_moderation: moderation, image_budget: Number(budget) }),
      };
      // Editing sends null to clear a size; creating just leaves it out.
      if (profile) await actions.edit(profile.id, { ...body, context_window: windowValue, ...(typedKey && { key: typedKey }) });
      else await actions.create({ ...body, needs_key: needsKey, ...(windowValue !== null && { context_window: windowValue }), ...(typedKey && { key: typedKey }) });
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
    (imageModel.trim() || null) !== (profile.image_model ?? null) ||
    (Boolean(imageModel.trim()) && (size !== profile.image_size || moderation !== profile.image_moderation || Number(budget) !== profile.image_budget)) ||
    windowValue !== (profile.context_window ?? null);

  const canSave = !busy && changed && windowValid && name.trim() && baseUrl.trim() && model.trim() && (editing || !needsKey || key.trim());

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

        <TextField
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
        />

        {needsKey && profile?.configured && !replacingKey && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium">API key</span>
            <div className="flex items-center gap-3 rounded-xl border border-border bg-bg px-3 py-2.5">
              <span aria-hidden="true" className="size-2.5 flex-none rounded-full bg-note-bar" />
              <span className="min-w-0 flex-1 truncate">{keyLabel(profile)}</span>
              <Button onClick={() => setReplacingKey(true)}>Replace</Button>
            </div>
          </div>
        )}

        {needsKey && !(profile?.configured && !replacingKey) && (
          <TextField
            label="API key"
            type="password"
            value={key}
            onChange={(e) => {
              setKey(e.target.value);
              setKeyCommitted(false);
            }}
            onBlur={() => setKeyCommitted(key.trim() !== "")}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste your API key"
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

        <TextField
          label="Image model (optional)"
          error={notice?.kind === "error" && notice.text.startsWith("Image model") && notice.text}
          value={imageModel}
          onChange={(e) => setImageModel(e.target.value)}
          placeholder="e.g. grok-imagine-image-2.0"
          spellCheck={false}
          description="Lets the model illustrate its replies. Leave blank if this provider has no image generation; the Illustrate button then stays hidden."
        />

        {imageModel.trim() && (
          <details className="rounded-xl border border-border px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium">Illustrations</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field className="flex flex-col gap-1">
                <Label className="text-[13px] font-medium">Image size</Label>
                <Select value={size} onChange={(v) => setSize(v as Profile["image_size"])} options={options(sizes)} />
              </Field>
              <Field className="flex flex-col gap-1">
                <Label className="text-[13px] font-medium">Moderation</Label>
                <Select value={moderation} onChange={(v) => setModeration(v as Profile["image_moderation"])} options={options(["low", "auto"])} />
              </Field>
              <TextField fieldClassName="sm:col-span-2" label="Image budget" type="number" min={0} step={1} required
                description="Images per chat this session. Set to 0 for unlimited."
                value={budget} onChange={(e) => setBudget(e.target.value)} />
            </div>
          </details>
        )}

        <CheckboxField
          label="Can read images"
          description="Turn on only if this model accepts image input (such as Grok, GPT-4o or LLaVA). Otherwise attaching images stays off."
          checked={vision}
          onChange={setVision}
        />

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
        description={`This also deletes its saved API key from ${profile?.key_store === "file" ? "the server" : "your keychain"}.`}
        confirmLabel="Remove"
        danger
        onConfirm={onDelete}
        onCancel={() => setConfirmRemove(false)}
      />
    </>
  );
}
