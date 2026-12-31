import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Origin } from "../components/ImageLightbox";
import {
  collectChatMedia,
  filterAndSortMedia,
  type ChatMediaItem,
  type MediaFilter,
  type MediaSort,
} from "../lib/chatMedia";
import type { Message } from "../types";

export interface JumpTarget {
  chatId?: string;
  turnIndex: number;
  mediaId: string;
  seq: number;
}

export interface LightboxState {
  items: ChatMediaItem[];
  index: number;
  fromGallery: boolean;
  getOrigin?: () => Origin | null;
}

export function useChatMediaViewer(chatId: string | null, messages: Message[], onSwitchChat?: (id: string) => void) {
  const items = useMemo(() => collectChatMedia(chatId, messages), [chatId, messages]);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [sort, setSort] = useState<MediaSort>("newest");
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [jumpTarget, setJumpTarget] = useState<JumpTarget | null>(null);
  const jumpSeq = useRef(0);

  useEffect(() => {
    setGalleryOpen(false);
    setFilter("all");
    setLightbox(null);
    setJumpTarget((prev) => (prev?.chatId && prev.chatId === chatId ? prev : null));
  }, [chatId]);

  const openFromChat = useCallback(
    (mediaId: string, getOrigin?: () => Origin | null) => {
      const idx = items.findIndex((item) => item.id === mediaId);
      if (idx < 0) return;
      setLightbox({ items, index: idx, fromGallery: false, getOrigin });
    },
    [items],
  );

  const openFromGallery = useCallback(
    (picked: ChatMediaItem, getOrigin?: () => Origin | null) => {
      const hasBoth =
        items.some((i) => i.kind === "image") && items.some((i) => i.kind === "video");
      const visible = filterAndSortMedia(items, hasBoth ? filter : "all", sort);
      const idx = visible.findIndex((item) => item.key === picked.key);
      if (idx < 0) return;
      setLightbox({ items: visible, index: idx, fromGallery: true, getOrigin });
    },
    [items, filter, sort],
  );

  const jumpToMessage = useCallback(
    (item: ChatMediaItem) => {
      setLightbox(null);
      setGalleryOpen(false);
      const targetChatId = item.chatId ?? chatId ?? undefined;
      setJumpTarget({ chatId: targetChatId, turnIndex: item.turnIndex, mediaId: item.id, seq: ++jumpSeq.current });
      if (targetChatId && targetChatId !== chatId) onSwitchChat?.(targetChatId);
    },
    [chatId, onSwitchChat],
  );

  const switchToGallery = useCallback(() => {
    setLightbox(null);
    setGalleryOpen(true);
  }, []);

  const setLightboxIndex = useCallback((index: number) => {
    setLightbox((prev) => (prev ? { ...prev, index } : null));
  }, []);

  // Stable, so providing it as context doesn't re-render every turn.
  const chatActions = useMemo(() => ({ openMedia: openFromChat, openGallery: () => setGalleryOpen(true) }), [openFromChat]);

  return {
    chatActions,
    items,
    galleryOpen,
    setGalleryOpen,
    filter,
    setFilter,
    sort,
    setSort,
    lightbox,
    closeLightbox: () => setLightbox(null),
    setLightboxIndex,
    openFromChat,
    openFromGallery,
    jumpToMessage,
    switchToGallery,
    jumpTarget,
  };
}
