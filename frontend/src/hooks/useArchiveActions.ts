import { useCallback, useEffect, useRef, useState } from "react";
import { useNotifications } from "../store/notifications";
import type { ChatSummary } from "../types";
import { useArchiveChat, useArchivedChats } from "./useChats";

export interface ArchiveNotice {
  id: string;
  title: string;
}

const UNDO_MS = 5000;

export function useArchiveActions(currentId: string | null, onClearCurrent: () => void) {
  const archived = useArchivedChats();
  const mutation = useArchiveChat();
  const [notice, setNotice] = useState<ArchiveNotice | null>(null);
  const timer = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const dismissNotice = useCallback(() => {
    clearTimer();
    setNotice(null);
  }, [clearTimer]);

  const archiveChat = useCallback(
    (chat: Pick<ChatSummary, "id" | "title">) => {
      useNotifications.getState().clearChat(chat.id);
      mutation.mutate({ id: chat.id, archived: true });
      if (chat.id === currentId) onClearCurrent();
      clearTimer();
      setNotice({ id: chat.id, title: chat.title });
      timer.current = window.setTimeout(() => setNotice(null), UNDO_MS);
    },
    [clearTimer, currentId, mutation, onClearCurrent],
  );

  const restoreChat = useCallback(
    (id: string) => {
      mutation.mutate({ id, archived: false });
      setNotice((cur) => (cur?.id === id ? null : cur));
    },
    [mutation],
  );

  const undoArchive = useCallback(() => {
    if (!notice) return;
    const id = notice.id;
    dismissNotice();
    mutation.mutate({ id, archived: false });
  }, [dismissNotice, mutation, notice]);

  return {
    archivedCount: archived.data?.length ?? 0,
    isPending: mutation.isPending,
    notice,
    archiveChat,
    restoreChat,
    undoArchive,
    dismissNotice,
  };
}
