import { useMemo, useState } from "react";
import { DialogTitle } from "@headlessui/react";
import { useArchivedChats } from "../hooks/useChats";
import type { ChatSummary } from "../types";
import { ArchiveIcon, ArchiveRestoreIcon, CloseIcon, TrashIcon } from "./icons";
import { Button, Modal, TextInput, focusRing } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenChat: (id: string) => void;
  onRestoreChat: (chat: ChatSummary) => void;
  onDeleteChat: (chat: ChatSummary) => void;
}

function formatArchivedDate(iso: string | null | undefined): string {
  if (!iso) return "Archived";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Archived";
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const formatted = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return `Archived ${formatted}`;
}

function messageLabel(count: number): string {
  return count === 1 ? "1 message" : `${count} messages`;
}

export function SettingsDialog({ open, onClose, onOpenChat, onRestoreChat, onDeleteChat }: Props) {
  const { data, isPending, error } = useArchivedChats(open);
  const [query, setQuery] = useState("");
  const archived = useMemo(() => data ?? [], [data]);
  const needle = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (needle ? archived.filter((c) => c.title.toLowerCase().includes(needle)) : archived),
    [archived, needle],
  );

  function close() {
    setQuery("");
    onClose();
  }

  return (
    <Modal open={open} onClose={close} className="w-[min(92vw,34rem)]">
      <div className="flex max-h-[84vh] flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-5 py-4">
          <DialogTitle as="h2" className="font-display text-lg font-semibold">
            Settings
          </DialogTitle>
          <Button
            variant="bare"
            type="button"
            aria-label="Close settings"
            onClick={close}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bubble hover:text-text"
          >
            <CloseIcon width={18} height={18} />
          </Button>
        </div>

        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto p-5">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[14px] font-semibold text-text">Archived chats</h3>
              <span className="rounded-full bg-bubble px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted">
                {archived.length}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-muted">
              Archived chats stay hidden from your sidebar without deleting their messages or media. Click a title to read, or restore it to pick up where you left off.
            </p>
          </div>

          {archived.length > 0 && (
            <TextInput
              type="search"
              aria-label="Filter archived chats"
              placeholder="Filter archived chats…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}

          {isPending && <p className="text-sm text-muted">Loading…</p>}
          {error && (
            <p role="alert" className="text-sm text-warn-bar">
              {error.message}
            </p>
          )}

          {!isPending && !error && archived.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-7 text-center text-[13.5px] text-muted">
              <ArchiveIcon width={20} height={20} />
              <div className="font-medium text-text">No archived chats</div>
              <p className="max-w-xs text-[12.5px] text-muted">
                Archive a chat from its sidebar menu to tuck it away without deleting it.
              </p>
            </div>
          )}

          {!isPending && !error && archived.length > 0 && filtered.length === 0 && (
            <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13.5px] text-muted">
              No archived chats match “{query.trim()}”.
            </p>
          )}

          {filtered.length > 0 && (
            <ul className="flex flex-col gap-2">
              {filtered.map((chat) => (
                <li
                  key={chat.id}
                  className="flex items-center gap-2.5 rounded-xl border border-border bg-bg px-3 py-2.5 transition-colors hover:border-[color-mix(in_srgb,var(--accent)_40%,var(--border))]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChat(chat.id);
                      close();
                    }}
                    title="Open archived chat to read"
                    className={`min-w-0 flex-1 rounded text-left transition-colors hover:text-accent ${focusRing}`}
                  >
                    <div className="truncate font-medium">{chat.title}</div>
                    <div className="truncate text-[12px] text-muted">
                      {messageLabel(chat.message_count)} · {formatArchivedDate(chat.archived_at)}
                    </div>
                  </button>
                  <div className="flex flex-none items-center gap-1.5">
                    <Button
                      type="button"
                      onClick={() => onRestoreChat(chat)}
                      className="gap-1.5 px-2.5 py-1 text-[12.5px]"
                    >
                      <ArchiveRestoreIcon width={14} height={14} />
                      Restore
                    </Button>
                    <Button
                      variant="bare"
                      type="button"
                      aria-label={`Delete ${chat.title}`}
                      title="Delete permanently"
                      onClick={() => onDeleteChat(chat)}
                      className="grid size-8 place-items-center rounded-lg text-muted hover:bg-warn-bg hover:text-warn-bar"
                    >
                      <TrashIcon width={15} height={15} />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end border-t border-border/70 px-5 py-3">
          <Button type="button" onClick={close}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
