import { DialogTitle } from "@headlessui/react";
import { useState } from "react";
import { characterImageUrl } from "../api";
import { MAX_CHARACTER_IMAGES, useCharacterActions, useCharacters } from "../hooks/useCharacters";
import { UserIcon } from "./icons";
import { Button, Modal, TextAreaField, TextField } from "./ui";

export interface SaveCharacterSource {
  chatId: string;
  imageId: string;
  url: string;
  prompt?: string | null;
}

interface Props {
  source: SaveCharacterSource | null;
  onClose: () => void;
}

export function SaveCharacterModal({ source, onClose }: Props) {
  return (
    <Modal open={source !== null} onClose={onClose} className="w-[min(94vw,30rem)]">
      {source && <SaveCharacterForm key={`${source.chatId}:${source.imageId}`} source={source} onClose={onClose} />}
    </Modal>
  );
}

function SaveCharacterForm({ source, onClose }: { source: SaveCharacterSource; onClose: () => void }) {
  const list = useCharacters(true);
  const actions = useCharacterActions();
  const existing = (list.data ?? []).filter((c) => c.images.length < MAX_CHARACTER_IMAGES);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [appearance, setAppearance] = useState(source.prompt ?? "");
  const [targetId, setTargetId] = useState<string>("");
  const [pinNow, setPinNow] = useState(true);
  const chosenId = targetId || existing[0]?.id || "";
  const busy = actions.create.isPending || actions.addImages.isPending || actions.setPinned.isPending;
  const err = actions.create.error?.message ?? actions.addImages.error?.message ?? actions.setPinned.error?.message;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    let savedId: string;
    if (mode === "new") {
      if (!name.trim()) return;
      const created = await actions.create.mutateAsync({
        name: name.trim(),
        notes: notes.trim(),
        appearance: appearance.trim(),
        from_chat_id: source.chatId,
        from_image_ids: [source.imageId],
      });
      savedId = created.id;
    } else {
      if (!chosenId) return;
      const updated = await actions.addImages.mutateAsync({
        id: chosenId,
        body: { from_chat_id: source.chatId, from_image_ids: [source.imageId] },
      });
      savedId = updated.id;
    }
    if (pinNow) {
      const current = await import("../api").then((m) => m.api.getChatCharacters(source.chatId)).catch(() => []);
      const ids = Array.from(new Set([...current.map((c) => c.id), savedId]));
      await actions.setPinned.mutateAsync({ chatId: source.chatId, characterIds: ids });
    }
    onClose();
  }

  return (
    <form className="space-y-4 p-5" onSubmit={(e) => void submit(e)}>
      <DialogTitle as="h2" className="font-display text-lg font-semibold">
        Save as character
      </DialogTitle>

      <div className="flex items-center gap-3 rounded-xl border border-border bg-bubble/60 p-2.5">
        <img src={source.url} alt="Character reference preview" className="size-16 flex-none rounded-lg object-cover" />
        <p className="text-xs text-muted">
          A permanent copy of this picture will be stored in your Characters library so you can reuse this look in any chat.
        </p>
      </div>

      {existing.length > 0 && (
        <div role="tablist" aria-label="Save mode" className="inline-flex rounded-lg border border-border bg-bubble p-0.5 text-xs">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "new"}
            onClick={() => setMode("new")}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${mode === "new" ? "bg-surface text-accent shadow-soft" : "text-muted hover:text-text"}`}
          >
            New character
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "existing"}
            onClick={() => setMode("existing")}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${mode === "existing" ? "bg-surface text-accent shadow-soft" : "text-muted hover:text-text"}`}
          >
            Add to existing ({existing.length})
          </button>
        </div>
      )}

      {mode === "new" ? (
        <>
          <TextField
            label="Character name"
            aria-label="Character name"
            required
            autoFocus
            maxLength={100}
            placeholder="e.g. Mira"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextAreaField
            label="Personality & lore"
            aria-label="Personality & lore"
            rows={3}
            maxLength={2000}
            description="Sent to the chat model whenever this character is active so their personality, voice, and backstory stay consistent."
            placeholder="Dry humor, fiercely loyal lighthouse keeper, speaks in calm short sentences…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <TextAreaField
            label="Visual appearance"
            aria-label="Visual appearance"
            rows={3}
            maxLength={5000}
            description={
              source.prompt
                ? "Started from this picture's prompt. Trim background or scene details so only the character's look stays."
                : "Sent to the image generator alongside this photo to keep their visual traits consistent."
            }
            placeholder="Short silver hair, olive trench coat, warm amber eyes…"
            value={appearance}
            onChange={(e) => setAppearance(e.target.value)}
          />
        </>
      ) : (
        <div className="space-y-2">
          <span className="text-sm font-medium">Choose character</span>
          <div className="max-h-48 space-y-1.5 overflow-y-auto">
            {existing.map((c) => (
              <label
                key={c.id}
                className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-2 text-sm transition-colors ${
                  chosenId === c.id ? "border-accent bg-accent/10" : "border-border bg-bubble/40 hover:bg-bubble"
                }`}
              >
                <input
                  type="radio"
                  name="target-character"
                  checked={chosenId === c.id}
                  onChange={() => setTargetId(c.id)}
                  className="accent-accent"
                />
                {c.images[0] ? (
                  <img src={characterImageUrl(c.id, c.images[0].id)} alt={c.name} className="size-9 rounded object-cover" />
                ) : (
                  <span className="grid size-9 place-items-center rounded bg-surface text-muted">
                    <UserIcon width={16} height={16} />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                <span className="text-xs text-muted">{c.images.length}/{MAX_CHARACTER_IMAGES}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
        <input type="checkbox" checked={pinNow} onChange={(e) => setPinNow(e.target.checked)} className="accent-accent" />
        Pin to this chat right away
      </label>

      {err && <p role="alert" className="text-sm text-warn-bar">{err}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button
          type="submit"
          variant="primary"
          disabled={busy || (mode === "new" ? !name.trim() : !chosenId)}
          loading={busy}
        >
          {mode === "new" ? "Save character" : "Add reference photo"}
        </Button>
      </div>
    </form>
  );
}
