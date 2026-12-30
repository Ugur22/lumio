import { DialogTitle } from "@headlessui/react";
import { useState } from "react";
import { characterImageUrl } from "../api";
import { MAX_CHARACTER_IMAGES, useCharacterActions, useCharacters } from "../hooks/useCharacters";
import type { Character } from "../types";
import { CharacterEditor } from "./CharacterEditor";
import { CloseIcon, PencilIcon, PinIcon, PlusIcon, TrashIcon, UserIcon, UsersIcon } from "./icons";
import { Button, ConfirmDialog, Modal, TextInput, focusRing } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  pinnedIds?: string[];
  onTogglePin?: (id: string) => void;
}

export function CharactersDialog({ open, onClose, pinnedIds = [], onTogglePin }: Props) {
  const list = useCharacters(open);
  const actions = useCharacterActions();
  const [editing, setEditing] = useState<Character | "new" | null>(null);
  const [deleting, setDeleting] = useState<Character | null>(null);
  const [search, setSearch] = useState("");
  const characters = Array.isArray(list.data) ? list.data : [];
  const query = search.trim().toLowerCase();
  const visible = query
    ? characters.filter(
        (c) =>
          c.name.toLowerCase().includes(query) ||
          c.notes.toLowerCase().includes(query) ||
          c.appearance.toLowerCase().includes(query),
      )
    : characters;

  function close() {
    setEditing(null);
    setSearch("");
    onClose();
  }

  return (
    <>
      <Modal open={open} onClose={close} className="w-[min(95vw,60rem)]">
        <div className="flex max-h-[86dvh] flex-col">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <UsersIcon width={21} height={21} className="flex-none text-accent" />
              <DialogTitle as="h2" className="truncate font-display text-xl font-semibold">
                {editing === "new" ? "New character" : editing ? editing.name : "Characters"}
              </DialogTitle>
              {editing === null && characters.length > 0 && (
                <span className="rounded-full bg-bubble px-2.5 py-0.5 text-xs font-medium text-muted">
                  {characters.length} saved
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {editing === null && (
                <Button variant="primary" className="inline-flex items-center gap-1.5" onClick={() => setEditing("new")}>
                  <PlusIcon width={15} height={15} /> New character
                </Button>
              )}
              <button
                type="button"
                aria-label="Close characters"
                onClick={close}
                className={`grid size-8 place-items-center rounded-full text-muted transition-colors hover:bg-bubble hover:text-text ${focusRing}`}
              >
                <CloseIcon width={18} height={18} />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {editing !== null ? (
              <CharacterEditor
                character={editing === "new" ? null : editing}
                onCancel={() => setEditing(null)}
                onSaved={() => setEditing(null)}
              />
            ) : list.isLoading ? (
              <p className="py-12 text-center text-sm text-muted">Loading characters…</p>
            ) : list.error ? (
              <p role="alert" className="text-sm text-warn-bar">{list.error.message}</p>
            ) : characters.length === 0 ? (
              <div className="mx-auto my-6 max-w-md rounded-2xl border border-dashed border-border bg-bubble/40 px-6 py-12 text-center">
                <span className="mx-auto mb-3 grid size-14 place-items-center rounded-full border border-border bg-surface text-muted">
                  <UserIcon width={28} height={28} />
                </span>
                <p className="font-display text-base font-semibold">No saved characters yet</p>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Create a character with personality, lore, and up to {MAX_CHARACTER_IMAGES} reference portraits so they stay consistent in both text replies and generated images across chats.
                </p>
                <Button variant="primary" className="mt-5 inline-flex items-center gap-1.5" onClick={() => setEditing("new")}>
                  <PlusIcon width={15} height={15} /> Create your first character
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                {characters.length >= 4 && (
                  <TextInput
                    aria-label="Search characters"
                    placeholder="Filter characters by name, personality, or look…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="max-w-sm"
                  />
                )}
                {visible.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted">No characters match “{search}”.</p>
                ) : (
                  <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                    {visible.map((char) => {
                      const isPinned = pinnedIds.includes(char.id);
                      return (
                        <li
                          key={char.id}
                          className={`group flex flex-col overflow-hidden rounded-2xl border bg-surface transition-shadow hover:shadow-soft ${
                            isPinned ? "border-accent/55 ring-1 ring-accent/20" : "border-border"
                          }`}
                        >
                          {/* Large portrait hero */}
                          <button
                            type="button"
                            aria-label={`Open ${char.name}`}
                            onClick={() => setEditing(char)}
                            className={`relative aspect-[4/3] w-full overflow-hidden bg-bubble/70 text-left ${focusRing}`}
                          >
                            {char.images[0] ? (
                              <img
                                src={characterImageUrl(char.id, char.images[0].id)}
                                alt={char.name}
                                className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03] motion-reduce:transition-none"
                              />
                            ) : (
                              <div className="flex size-full flex-col items-center justify-center gap-1.5 text-muted">
                                <UserIcon width={36} height={36} />
                                <span className="text-xs">No portrait yet</span>
                              </div>
                            )}

                            <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                              {char.images.length}/{MAX_CHARACTER_IMAGES} {char.images.length === 1 ? "photo" : "photos"}
                            </span>

                            {char.images.length > 1 && (
                              <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1">
                                {char.images.slice(1, 4).map((img) => (
                                  <img
                                    key={img.id}
                                    src={characterImageUrl(char.id, img.id)}
                                    alt=""
                                    className="size-7 rounded-md border border-white/75 object-cover object-top shadow-sm"
                                  />
                                ))}
                              </div>
                            )}

                            {isPinned && (
                              <span className="absolute left-2.5 top-2.5 inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-medium text-white shadow-sm">
                                <PinIcon width={11} height={11} /> Pinned
                              </span>
                            )}
                          </button>

                          {/* Details */}
                          <div className="flex flex-1 flex-col gap-2 p-4">
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setEditing(char)}
                                className={`truncate text-left font-display text-base font-semibold hover:text-accent ${focusRing} rounded`}
                              >
                                {char.name}
                              </button>
                            </div>

                            {char.notes ? (
                              <p className="line-clamp-3 text-[13px] leading-relaxed text-text/85">{char.notes}</p>
                            ) : null}

                            {char.appearance ? (
                              <p className="line-clamp-2 text-xs leading-relaxed text-muted">{char.appearance}</p>
                            ) : !char.notes ? (
                              <p className="text-xs italic text-muted">No personality or appearance added yet.</p>
                            ) : null}
                          </div>

                          {/* Card actions */}
                          <div className="flex items-center justify-between gap-2 border-t border-border/70 bg-bubble/35 px-3.5 py-2.5">
                            {onTogglePin ? (
                              <button
                                type="button"
                                aria-pressed={isPinned}
                                onClick={() => onTogglePin(char.id)}
                                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                                  isPinned
                                    ? "border-accent/50 bg-accent/15 text-accent hover:bg-accent/20"
                                    : "border-border bg-surface text-text hover:bg-bubble"
                                } ${focusRing}`}
                              >
                                <PinIcon width={12} height={12} />
                                {isPinned ? "Pinned to chat" : "Pin to chat"}
                              </button>
                            ) : (
                              <span />
                            )}
                            <div className="flex items-center gap-1">
                              <Button
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs"
                                onClick={() => setEditing(char)}
                              >
                                <PencilIcon width={12} height={12} /> Edit
                              </Button>
                              <Button
                                aria-label={`Delete ${char.name}`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-muted hover:text-warn-bar"
                                onClick={() => setDeleting(char)}
                              >
                                <TrashIcon width={13} height={13} />
                              </Button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </Modal>
      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete ${deleting.name}?` : "Delete character?"}
        description="This removes the character and its saved reference photos from all chats."
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (deleting) actions.remove.mutate(deleting.id);
          setDeleting(null);
        }}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}
