import { useState } from "react";
import { DialogTitle } from "@headlessui/react";
import { useProfileActions, useProfiles } from "../hooks/useProfiles";
import { useTrial } from "../hooks/useTrial";
import { formatTokens } from "../lib/context";
import { directImageLabel } from "../lib/illustrations";
import { hostOf, keyLabel, profileLabel } from "../lib/providers";
import { effectiveVideoProvider, isVideoEnabled, videoModelName, videoProviderLabel } from "../lib/videos";
import { bannerText, trialActive, trialBanner, TRIAL_LOCKED } from "../lib/trial";
import type { Profile } from "../types";
import { PlusIcon } from "./icons";
import { ProviderForm } from "./ProviderForm";
import { Button, Modal, PressButton, focusRing } from "./ui";
import { WebSearchSection } from "./WebSearchSection";

interface Props {
  open: boolean;
  onClose: () => void;
}

type View = { kind: "list" } | { kind: "form"; profile: Profile | null };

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
        <ProviderForm key={view.profile?.id ?? "new"} profile={view.profile} onDone={() => setView({ kind: "list" })} />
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
                ) : p.image_only ? (
                  `Images only · ${p.image_key_profile ? "Shared BeatAPI key" : keyLabel(p)}`
                ) : p.video_only ? (
                  `Videos only · ${p.video_key_profile ? `Shared ${videoProviderLabel(effectiveVideoProvider(p))} key` : keyLabel(p)}`
                ) : (
                  <>
                    {hostOf(p.base_url)} · {p.model} · {keyLabel(p)}
                    {p.context_window ? ` · ${formatTokens(p.context_window)} context` : ""}
                  </>
                )}
              </div>
              {p.image_model && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {directImageLabel(p) && <span>{directImageLabel(p)}</span>}
                  <span>{p.image_size}</span>
                  {p.image_provider === "profile" && p.image_size.includes("1792") && <span className="rounded bg-warn-bg px-1.5 py-0.5 text-warn-bar">2K · higher cost</span>}
                </div>
              )}
              {isVideoEnabled(p) && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span>{videoProviderLabel(effectiveVideoProvider(p))} · {videoModelName(p.video_model)}</span>
                  <span>{p.video_resolution} · {p.video_ratio} · {p.video_duration}s</span>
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
