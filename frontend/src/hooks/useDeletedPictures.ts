import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { chatKey } from "./useChats";

// Which of these pictures the chat no longer holds. Reads the chat that is already loaded, and never fetches it: a picture
// that fails to load may only be a bad connection, while a record that is gone stays gone.
export function useDeletedPictures(chatId: string, ids: string[]): string[] {
  const { data: chat } = useQuery({ queryKey: chatKey(chatId), queryFn: () => api.getChat(chatId), enabled: false });
  if (!chat?.messages || ids.length === 0) return [];
  const held = new Set(chat.messages.flatMap((m) => m.images ?? []).map((image) => image.id));
  return ids.filter((id) => !held.has(id));
}
