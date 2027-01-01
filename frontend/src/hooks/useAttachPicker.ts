import { useCallback, useMemo, useState } from "react";
import { collectChatMedia, filterAndSortMedia, type ChatMediaItem } from "../lib/chatMedia";
import { pickNumbers, togglePick } from "../lib/imagePicks";
import { useAttachScope } from "./useAttachScope";
import { useChat } from "./useChats";
import { useGallerySearch } from "./useGallerySearch";
import { useMediaLibrary } from "./useMediaLibrary";

export function useAttachPicker(chatId: string | null, max: number) {
  const { data: chat, isLoading: chatLoading } = useChat(chatId);
  const chatItems = useMemo(
    () => filterAndSortMedia(collectChatMedia(chatId, chat?.messages ?? []), "image", "newest"),
    [chatId, chat?.messages],
  );
  const [scope, setScope] = useAttachScope(chatItems.length, chatLoading);
  const [picks, setPicks] = useState<readonly ChatMediaItem[]>([]);
  const { search, query, setSearch } = useGallerySearch();
  const library = useMediaLibrary(scope === "all", "image", "newest", query);
  const numbers = useMemo(() => pickNumbers(picks), [picks]);
  const toggle = useCallback((item: ChatMediaItem) => setPicks((cur) => togglePick(cur, item, max)), [max]);

  return { scope, setScope, chatItems, chatLoading, library, search, query, setSearch, picks, numbers, toggle };
}
