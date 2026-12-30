import type { ArchiveNotice } from "../hooks/useArchiveActions";
import type { Chat, ChatSummary } from "../types";
import { ArchiveIcon, ArchiveRestoreIcon, TrashIcon } from "./icons";
import { Button, PressButton, focusRing } from "./ui";

interface BarProps {
  chat: Chat;
  pending?: boolean;
  onRestore: (id: string) => void;
  onDelete: (chat: ChatSummary) => void;
}

function toSummary(chat: Chat): ChatSummary {
  return {
    id: chat.id,
    title: chat.title,
    updated: chat.updated,
    message_count: chat.messages.length,
    pinned: chat.pinned,
    archived: chat.archived,
    archived_at: chat.archived_at,
  };
}

export function ArchivedChatBar({ chat, pending, onRestore, onDelete }: BarProps) {
  return (
    <div className="mx-auto w-full max-w-[740px] px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-4 py-3 shadow-soft">
        <div className="flex items-center gap-2.5 text-[14px] text-muted">
          <ArchiveIcon width={16} height={16} className="flex-none text-accent" />
          <span>
            <strong className="font-semibold text-text">This chat is archived.</strong> Restore it to continue writing.
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="danger" onClick={() => onDelete(toSummary(chat))}>
            <TrashIcon width={14} height={14} />
            Delete
          </Button>
          <PressButton type="button" variant="primary" disabled={pending} onClick={() => onRestore(chat.id)} hover={1.02} press={0.97}>
            <ArchiveRestoreIcon width={15} height={15} />
            Restore chat
          </PressButton>
        </div>
      </div>
    </div>
  );
}

interface ToastProps {
  notice: ArchiveNotice | null;
  onUndo: () => void;
  onDismiss: () => void;
}

export function ArchiveToast({ notice, onUndo, onDismiss }: ToastProps) {
  if (!notice) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-30 flex items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-[13.5px] text-text shadow-lift max-[720px]:bottom-4 max-[720px]:left-4 max-[720px]:right-4 max-[720px]:justify-between"
    >
      <span className="truncate">Archived “{notice.title}”</span>
      <div className="flex flex-none items-center gap-1">
        <button
          type="button"
          onClick={onUndo}
          className={`rounded-md px-2 py-0.5 font-semibold text-accent hover:bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] ${focusRing}`}
        >
          Undo
        </button>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className={`rounded-md px-1.5 py-0.5 text-muted hover:bg-bubble hover:text-text ${focusRing}`}
        >
          ×
        </button>
      </div>
    </div>
  );
}
