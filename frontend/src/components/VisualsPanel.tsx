import { DialogTitle } from "@headlessui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, characterImageUrl } from "../api";
import { useChatCharacters } from "../hooks/useCharacters";
import { visualsKey } from "../hooks/useChats";
import { useProfileActions } from "../hooks/useProfiles";
import { formatUsd } from "../lib/illustrations";
import { bibleNames } from "../lib/visuals";
import type { Profile, Visuals } from "../types";
import { PlusIcon, TrashIcon, UserIcon } from "./icons";
import { Button, Modal, TextAreaField, TextField, TextInput } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  chatId: string;
  profile?: Profile;
  bible: string;
  visuals?: Visuals;
  error: Error | null;
  onOpenCharacters?: () => void;
}

export function VisualsPanel(props: Props) {
  return (
    <Modal open={props.open} onClose={props.onClose} className="w-[min(94vw,34rem)]">
      <div className="space-y-4 p-5">
        <DialogTitle as="h2" className="font-display text-lg font-semibold">Visuals</DialogTitle>
        {props.visuals ? <Editor {...props} visuals={props.visuals} /> :
          props.error ? <p role="alert">{props.error.message}</p> : <p className="text-muted">Loading…</p>}
      </div>
    </Modal>
  );
}

function Editor({ visuals, bible, chatId, profile, onClose, onOpenCharacters }: Props & { visuals: Visuals }) {
  const qc = useQueryClient();
  const actions = useProfileActions();
  const pinnedChars = useChatCharacters(chatId).data ?? [];
  const [style, setStyle] = useState(visuals.style);
  const [cast, setCast] = useState(Object.entries(visuals.cast));
  const [budget, setBudget] = useState(String(profile?.image_budget ?? 0));
  const names = cast.map(([name]) => name.trim().toLowerCase());
  const duplicates = new Set(names).size !== names.length;
  const seeds = bibleNames(bible).filter((name) => !names.includes(name.toLowerCase()));
  const save = useMutation({
    mutationFn: async () => {
      if (profile?.image_model && Number(budget) !== profile.image_budget) {
        await actions.edit(profile.id, { image_budget: Number(budget) });
      }
      return api.saveVisuals(chatId, { style, cast: Object.fromEntries(cast.map(([name, look]) => [name.trim(), look])) });
    },
    onSuccess: (data) => {
      qc.setQueryData(visualsKey(chatId), data);
      onClose();
    },
  });

  function change(index: number, entry: [string, string]) {
    setCast(cast.map((row, i) => i === index ? entry : row));
  }

  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate(); }}>
      <TextAreaField label="Style" aria-label="Style" rows={3} maxLength={5000} value={style} onChange={(e) => setStyle(e.target.value)}
        description="Applied to every illustration in this chat."
        placeholder="Watercolor, muted ochres, soft side light, 1920s…" />
      <section className="space-y-2 rounded-xl border border-border bg-bubble/40 p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Pinned characters</h3>
          {onOpenCharacters && (
            <Button type="button" variant="link" onClick={() => { onClose(); onOpenCharacters(); }}>
              Manage library
            </Button>
          )}
        </div>
        {pinnedChars.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {pinnedChars.map((c) => (
              <span key={c.id} className="inline-flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">
                {c.images[0] ? (
                  <img src={characterImageUrl(c.id, c.images[0].id)} alt="" className="size-4 rounded-full object-cover" />
                ) : (
                  <UserIcon width={12} height={12} />
                )}
                {c.name}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted">
            No saved characters pinned to this chat yet. Pin reusable characters from the composer or Characters library.
          </p>
        )}
      </section>
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Cast</h3>
          <Button variant="link" className="disabled:text-muted disabled:no-underline disabled:opacity-60" disabled={!seeds.length || cast.length >= 200}
            onClick={() => setCast([...cast, ...seeds.map((n): [string, string] => [n, ""])].slice(0, 200))}>
            Seed from bible
          </Button>
        </div>
        <p className="text-xs text-muted">
          Only named characters appear in the prompt. To seed names, use “Name: description” in the story bible.
        </p>
        {cast.map(([name, look], i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
            <TextInput aria-label="Character name" placeholder="Name" value={name} maxLength={100} required
              onChange={(e) => change(i, [e.target.value, look])} />
            <TextInput aria-label="Appearance" className="max-sm:col-span-2 max-sm:row-start-2" placeholder="Appearance" value={look}
              maxLength={5000} onChange={(e) => change(i, [name, e.target.value])} />
            <Button aria-label={`Remove ${name || "character"}`} onClick={() => setCast(cast.filter((_, j) => j !== i))}>
              <TrashIcon width={16} height={16} />
            </Button>
          </div>
        ))}
        {duplicates && <p role="alert" className="text-sm text-warn-bar">Give each character a unique name.</p>}
        <Button variant="secondary" className="inline-flex items-center gap-1.5" disabled={cast.length >= 200} onClick={() => setCast([...cast, ["", ""]])}>
          <PlusIcon width={16} height={16} /> Add character
        </Button>
      </section>
      <section className="space-y-3 rounded-xl border border-border p-3">
        {profile?.image_model && <p className="text-[13px] font-medium">
          Illustrations via {profile.image_provider === "modelark" ? "ModelArk · Seedream 5.5" : profile.name}
        </p>}
        <div className="flex flex-wrap justify-between gap-1 text-[13px] tabular-nums">
          <span>{visuals.images_generated} images this session</span>
          <span className="text-muted">Estimated spend {visuals.estimated_spend === null ? "unavailable" :
            formatUsd(visuals.estimated_spend)}</span>
        </div>
        {profile?.image_model ? (
          <TextField type="number" label="Image budget" min={0} step={1} required value={budget} onChange={(e) => setBudget(e.target.value)}
            description={`Each chat using ${profile.name} gets this limit. Set to 0 for unlimited.`} />
        ) : <p className="text-xs text-muted">Set an image model in Providers to enable illustrations.</p>}
      </section>
      {save.error && <p role="alert" className="text-sm text-warn-bar">{save.error.message}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={duplicates || names.includes("")} loading={save.isPending}>Save visuals</Button>
      </div>
    </form>
  );
}
