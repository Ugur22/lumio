import { DialogTitle } from "@headlessui/react";
import { useState } from "react";
import { useShotActions, useShots } from "../hooks/useShots";
import { closeShots, openEditShot, openNewShot, openShots, selectShot, useShotsStore, type ShotsView } from "../store/shots";
import type { Shot } from "../types";
import { PencilIcon, PlusIcon, TrashIcon } from "./icons";
import { Button, Modal, TextAreaField, TextField } from "./ui";

export function ShotsDialog() {
  const view = useShotsStore((s) => s.view);
  return (
    <Modal open={view !== null} onClose={closeShots} className="w-[min(94vw,32rem)]">
      {view?.kind === "list" && <ShotList />}
      {view?.kind === "form" && <ShotForm key={view.shot?.id ?? "new"} view={view} />}
    </Modal>
  );
}

function ShotList() {
  const { data: shots = [], error } = useShots();
  const { remove } = useShotActions();
  // Deleting takes a second press on the same row instead of a dialog on top of this one.
  const [confirming, setConfirming] = useState<string | null>(null);
  const problem = remove.error ?? error;

  return (
    <div className="space-y-4 p-5">
      <DialogTitle as="h2" className="font-display text-lg font-semibold">Shots</DialogTitle>
      <p className="text-xs text-muted">Reusable scenes: pose, framing, light and background. They work with any character.</p>
      {shots.length === 0 && <p className="text-sm text-muted">No shots saved yet.</p>}
      <ul className="max-h-[50vh] space-y-1.5 overflow-y-auto">
        {shots.map((shot) => (
          <li key={shot.id} className="flex items-start gap-2 rounded-xl border border-border bg-bubble/40 p-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{shot.name}</p>
              <p className="line-clamp-2 break-words text-xs text-muted">{shot.text}</p>
            </div>
            <Button aria-label={`Edit ${shot.name}`} onClick={() => openEditShot(shot)}>
              <PencilIcon width={15} height={15} />
            </Button>
            <Button
              variant="danger"
              aria-label={confirming === shot.id ? `Confirm deleting ${shot.name}` : `Delete ${shot.name}`}
              disabled={remove.isPending}
              onClick={() => (confirming === shot.id ? remove.mutate(shot.id) : setConfirming(shot.id))}
            >
              {confirming === shot.id ? "Delete?" : <TrashIcon width={15} height={15} />}
            </Button>
          </li>
        ))}
      </ul>
      {problem && <p role="alert" className="text-sm text-warn-bar">{problem.message}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={closeShots}>Close</Button>
        <Button variant="primary" onClick={() => openNewShot()}>
          <PlusIcon width={15} height={15} /> New shot
        </Button>
      </div>
    </div>
  );
}

function ShotForm({ view }: { view: Extract<ShotsView, { kind: "form" }> }) {
  const editing: Shot | undefined = view.shot;
  const { create, update } = useShotActions();
  const [name, setName] = useState(editing?.name ?? "");
  const [text, setText] = useState(editing?.text ?? view.text ?? "");
  const busy = create.isPending || update.isPending;
  const error = create.error ?? update.error;
  const done = editing ? openShots : closeShots;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !name.trim() || !text.trim()) return;
    const body = { name: name.trim(), text: text.trim() };
    if (editing) update.mutate({ id: editing.id, body }, { onSuccess: done });
    else
      create.mutate(body, {
        onSuccess: (created) => {
          selectShot(created);
          view.onSaved?.();
          done();
        },
      });
  }

  return (
    <form className="space-y-4 p-5" onSubmit={submit}>
      <DialogTitle as="h2" className="font-display text-lg font-semibold">{editing ? "Edit shot" : "Save a shot"}</DialogTitle>
      <TextField label="Name" aria-label="Shot name" required autoFocus maxLength={60} placeholder="e.g. Railing, midday" value={name} onChange={(e) => setName(e.target.value)} />
      <TextAreaField
        label="Scene"
        aria-label="Scene"
        required
        rows={7}
        maxLength={5000}
        description="Keep pose, framing, light and background. Leave out names, faces and “same person as the photo”: the character brings those."
        placeholder="Waist-up framing, both hands on hips; crisp midday sunlight. Behind the subject: white metal railing, bright blue sky…"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && <p role="alert" className="text-sm text-warn-bar">{error.message}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={done} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={!name.trim() || !text.trim()} loading={busy}>Save shot</Button>
      </div>
    </form>
  );
}
