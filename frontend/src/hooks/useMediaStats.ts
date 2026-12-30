import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { chatKey, chatsKey } from "./useChats";

export const mediaStatsKey = ["media-stats"] as const;

const watched: unknown[] = [chatKey("")[0], chatsKey[0]];

// Pictures and videos reach a chat from many places (replies, price cards, retries), and every one of them ends in a
// chat or chat-list update, so the totals follow those instead of each place having to remember them.
export function useMediaStats() {
  const qc = useQueryClient();
  useEffect(
    () =>
      qc.getQueryCache().subscribe((event) => {
        if (event.type !== "updated" || event.action.type !== "success") return;
        if (watched.includes(event.query.queryKey[0])) void qc.invalidateQueries({ queryKey: mediaStatsKey });
      }),
    [qc],
  );
  return useQuery({ queryKey: mediaStatsKey, queryFn: api.getMediaStats });
}
