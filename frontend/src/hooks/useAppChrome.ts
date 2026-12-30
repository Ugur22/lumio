import { useEffect, useRef, type TouchEvent } from "react";
import { pageTitle } from "../lib/brand";
import { useNotifications } from "../store/notifications";
import type { ChatSummary } from "../types";

export function useAppChrome(currentId: string | null, chats: ChatSummary[] | undefined, listReady: boolean) {
  const unreadCount = useNotifications((s) => Object.keys(s.unread).length);
  useEffect(() => useNotifications.getState().setActiveChat(currentId), [currentId]);
  useEffect(() => {
    const syncRead = () => {
      if (!document.hidden) useNotifications.getState().markActiveRead();
    };
    document.addEventListener("visibilitychange", syncRead);
    window.addEventListener("focus", syncRead);
    return () => {
      document.removeEventListener("visibilitychange", syncRead);
      window.removeEventListener("focus", syncRead);
    };
  }, []);
  useEffect(() => {
    if (listReady && chats) useNotifications.getState().pruneUnread(chats.map((c) => c.id));
  }, [listReady, chats]);
  useEffect(() => {
    document.title = pageTitle(unreadCount);
    return () => {
      document.title = pageTitle();
    };
  }, [unreadCount]);

  // Touches that start on the composer can't scroll anything themselves, so hand the drag to the message list.
  const lastY = useRef<number | null>(null);
  const dragStart = (e: TouchEvent) => {
    lastY.current = e.touches[0]?.clientY ?? null;
  };
  const dragScroll = (e: TouchEvent) => {
    const t = e.target as HTMLElement;
    const y = e.touches[0]?.clientY;
    const prev = lastY.current;
    lastY.current = y ?? null;
    if (y === undefined || prev === null) return;
    if (t instanceof HTMLTextAreaElement && t.scrollHeight > t.clientHeight) return;
    e.currentTarget.parentElement?.querySelector<HTMLElement>("[data-image-bounds]")?.scrollBy(0, prev - y);
  };

  return { unreadCount, dragStart, dragScroll };
}
