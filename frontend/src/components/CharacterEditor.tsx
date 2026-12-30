import { useRef, useState } from "react";
import { characterImageUrl } from "../api";
import { MAX_CHARACTER_IMAGES, useCharacterActions } from "../hooks/useCharacters";
import { ACCEPT_ATTR, prepareImage, type Attachment } from "../lib/images";
import type { Character } from "../types";
import { ChevronLeftIcon, PlusIcon, TrashIcon, UserIcon } from "./icons";
import { Button, TextAreaField, TextField, focusRing } from "./ui";

interface Props {
  character: Character | null;
  onCancel: () => void;
  onSaved: () => void;
}

type PreviewItem =
  | { kind: "saved"; id: string; url: string }
  | { kind: "pending"; index: number; url: string };

export function CharacterEditor({ character, onCancel, onSaved }: Props) {
  const actions = useCharacterActions();
  const [name, setName] = useState(character?.name ?? "");
  const [appearance, setAppearance] = useState(character?.appearance ?? "");
  const [notes, setNotes] = useState(character?.notes ?? "");
  const [existingImages, setExistingImages] = useState(character?.images ?? []);
  const [pending, setPending] = useState<Attachment[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const previews: PreviewItem[] = [
    ...(character
      ? existingImages.map((img): PreviewItem => ({
          kind: "saved",
          id: img.id,
          url: characterImageUrl(character.id, img.id),
        }))
      : []),
    ...pending.map((item, index): PreviewItem => ({ kind: "pending", index, url: item.preview })),
  ];
  const activePreview = previews[Math.min(selectedIdx, Math.max(previews.length - 1, 0))] ?? null;
  const remaining = MAX_CHARACTER_IMAGES - previews.length;
  const busy = actions.create.isPending || actions.update.isPending || actions.addImages.isPending || actions.removeImage.isPending;
  const err =
    uploadError ??
    actions.create.error?.message ??
    actions.update.error?.message ??
    actions.addImages.error?.message ??
    actions.removeImage.error?.message;

  async function onPickFiles(files: File[]) {
    setUploadError(null);
    const slice = files.filter((f) => f.type.startsWith("image/")).slice(0, Math.max(remaining, 0));
    const added: Attachment[] = [];
    for (const file of slice) {
      try {
        added.push(await prepareImage(file));
      } catch (e) {
        setUploadError((e as Error).message);
      }
    }
    if (added.length > 0) {
      setPending((cur) => [...cur, ...added].slice(0, MAX_CHARACTER_IMAGES - existingImages.length));
    }
  }

  async function removeSavedImage(imageId: string) {
    if (!character) return;
    setUploadError(null);
    const updated = await actions.removeImage.mutateAsync({ id: character.id, imageId });
    setExistingImages(updated.images);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setUploadError(null);
    if (!character) {
      await actions.create.mutateAsync({
        name: name.trim(),
        appearance: appearance.trim(),
        notes: notes.trim(),
        images: pending.map((p) => p.upload),
      });
    } else {
      await actions.update.mutateAsync({
        id: character.id,
        body: { name: name.trim(), appearance: appearance.trim(), notes: notes.trim() },
      });
      if (pending.length > 0) {
        await actions.addImages.mutateAsync({
          id: character.id,
          body: { images: pending.map((p) => p.upload) },
        });
      }
    }
    onSaved();
  }

  return (
    <form className="space-y-5" onSubmit={(e) => void submit(e)}>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[19rem_minmax(0,1fr)]">
        {/* Left column: large portrait preview + reference photo slots */}
        <section
          onDragOver={(e) => {
            if (remaining <= 0 || !Array.from(e.dataTransfer.types).includes("Files")) return;
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (remaining > 0) void onPickFiles(Array.from(e.dataTransfer.files));
          }}
          className="space-y-3"
        >
          <div
            className={`relative aspect-[4/5] w-full overflow-hidden rounded-2xl border bg-bubble/60 transition-colors ${
              dragging ? "border-accent ring-2 ring-accent/30" : "border-border"
            }`}
          >
            {activePreview ? (
              <img
                src={activePreview.url}
                alt={name || "Character portrait"}
                className="size-full object-cover object-top"
              />
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => picker.current?.click()}
                className={`flex size-full flex-col items-center justify-center gap-2 p-6 text-center text-muted transition-colors hover:bg-bubble hover:text-text ${focusRing}`}
              >
                <span className="grid size-14 place-items-center rounded-full border border-border bg-surface">
                  <UserIcon width={26} height={26} />
                </span>
                <span className="text-sm font-medium text-text">Add reference portrait</span>
                <span className="text-xs text-muted">Click or drop up to {MAX_CHARACTER_IMAGES} photos</span>
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-text">Reference photos ({previews.length}/{MAX_CHARACTER_IMAGES})</span>
              {remaining > 0 && previews.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => picker.current?.click()}
                  className={`font-medium text-accent hover:underline ${focusRing} rounded`}
                >
                  + Add photo
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {previews.map((item, idx) => {
                const selected = idx === Math.min(selectedIdx, previews.length - 1);
                return (
                  <div
                    key={item.kind === "saved" ? item.id : `pending-${item.index}`}
                    className={`group relative aspect-square overflow-hidden rounded-xl border bg-surface transition-all ${
                      selected ? "border-accent ring-2 ring-accent/30" : "border-border"
                    }`}
                  >
                    <button
                      type="button"
                      aria-label={`Preview photo ${idx + 1}`}
                      onClick={() => setSelectedIdx(idx)}
                      className={`size-full ${focusRing}`}
                    >
                      <img src={item.url} alt="" className="size-full object-cover object-top" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove reference photo ${idx + 1}`}
                      disabled={busy}
                      onClick={() => {
                        if (item.kind === "saved") void removeSavedImage(item.id);
                        else setPending((cur) => cur.filter((_, j) => j !== item.index));
                      }}
                      className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-black/75 text-white opacity-90 transition-colors hover:bg-warn-bar"
                    >
                      <TrashIcon width={11} height={11} />
                    </button>
                  </div>
                );
              })}

              {remaining > 0 && (
                <button
                  type="button"
                  aria-label="Add photos"
                  disabled={busy}
                  onClick={() => picker.current?.click()}
                  className={`flex aspect-square flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-border bg-bubble/40 text-muted transition-colors hover:border-accent/60 hover:bg-bubble hover:text-accent ${focusRing}`}
                >
                  <PlusIcon width={18} height={18} />
                  <span className="text-[10px] font-medium">Add</span>
                </button>
              )}
            </div>

            <p className="text-[11px] leading-snug text-muted">
              1–2 clear portraits work best. On Seedream 5.5, each reference photo adds $0.008 per image.
            </p>
          </div>

          <input
            ref={picker}
            type="file"
            accept={ACCEPT_ATTR}
            multiple
            hidden
            onChange={(e) => {
              void onPickFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
        </section>

        {/* Right column: identity, personality & lore, visual appearance */}
        <section className="space-y-4">
          <TextField
            label="Name"
            aria-label="Character name"
            required
            autoFocus={!character}
            maxLength={100}
            placeholder="e.g. Zeina"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <TextAreaField
            label="Personality & lore"
            aria-label="Personality & lore"
            rows={4}
            maxLength={2000}
            description="Sent to the chat model whenever this character is active so their personality, voice, and backstory stay consistent across chats."
            placeholder="Warm, confident, quick-witted; speaks casually and hates being talked down to…"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <TextAreaField
            label="Visual appearance"
            aria-label="Visual appearance"
            rows={4}
            maxLength={5000}
            description="Sent to the image generator alongside reference photos (and as fallback on text-only image providers)."
            placeholder="Teal satin hijab, mustard undercap, warm brown eyes, relaxed editorial portrait…"
            value={appearance}
            onChange={(e) => setAppearance(e.target.value)}
          />
        </section>
      </div>

      {err && <p role="alert" className="text-sm text-warn-bar">{err}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button type="button" className="inline-flex items-center gap-1 text-muted hover:text-text" onClick={onCancel} disabled={busy}>
          <ChevronLeftIcon width={15} height={15} /> Back to library
        </Button>
        <div className="flex items-center gap-2">
          <Button type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()} loading={busy}>
            {character ? "Save changes" : "Create character"}
          </Button>
        </div>
      </div>
    </form>
  );
}
