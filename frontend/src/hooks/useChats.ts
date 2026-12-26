import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { profilesKey } from "./useProfiles";
import { trialKey } from "./useTrial";
import { trialFailure } from "../lib/trial";
import { whenIdle } from "../store/proposals";
import type { Chat, ChatModelBody, ContextInfo, IllustrationFailure, ImageUpload, SourceRef } from "../types";

export const chatsKey = ["chats"] as const;
export const chatKey = (id: string) => ["chat", id] as const;
export const visualsKey = (id: string) => ["visuals", id] as const;
export const contextKey = (id: string) => ["context", id] as const;

export function useChatList() {
  return useQuery({ queryKey: chatsKey, queryFn: api.listChats });
}

export function useChat(id: string | null) {
  return useQuery({
    queryKey: chatKey(id ?? ""),
    queryFn: () => api.getChat(id as string),
    enabled: id !== null,
  });
}

// staleTime 0 so opening a chat re-measures it; the global default would keep the first answer forever.
export function useChatContext(id: string | null) {
  return useQuery({
    queryKey: contextKey(id ?? ""),
    queryFn: () => api.getContext(id as string),
    enabled: id !== null,
    staleTime: 0,
  });
}

export function useCreateChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: api.createChat,
    onSuccess: (chat) => {
      qc.setQueryData(chatKey(chat.id), chat);
      return qc.invalidateQueries({ queryKey: chatsKey });
    },
  });
}

// A model change moves the context window with it, so the meter is re-measured as well.
export function useSetChatModel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: ChatModelBody }) => api.setChatModel(id, body),
    onSuccess: (chat) => {
      qc.setQueryData(chatKey(chat.id), chat);
      void qc.invalidateQueries({ queryKey: chatKey(chat.id) });
      void qc.invalidateQueries({ queryKey: contextKey(chat.id) });
    },
  });
}

export function useRenameChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => api.renameChat(id, title),
    onSuccess: (chat) => {
      qc.setQueryData(chatKey(chat.id), chat);
      return qc.invalidateQueries({ queryKey: chatsKey });
    },
  });
}

export function useDeleteChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteChat(id),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: chatKey(id) });
      qc.removeQueries({ queryKey: visualsKey(id) });
      return qc.invalidateQueries({ queryKey: chatsKey });
    },
  });
}

// `context` comes from the `done` event; the stop path has none and refetches instead.
export type SentChat = Chat & { context?: ContextInfo; trial?: { remaining: number } };

interface SendVars {
  chatId: string | null;
  content: string;
  images: ImageUpload[];
  web: boolean;
  illustrate: boolean;
  video?: boolean;
  model?: ChatModelBody;
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onReasoning: (text: string) => void;
  onSources: (sources: SourceRef[], notes: string[], query: string | null) => void;
  onIllustrationFailed: (failure: IllustrationFailure) => void;
}

// After Stop the server saves the partial reply on its own schedule, so poll briefly for it.
async function savedAfterStop(id: string, knownCount: number): Promise<Chat> {
  let chat = await api.getChat(id);
  for (let i = 0; i < 10 && chat.messages.length <= knownCount; i++) {
    await new Promise((r) => setTimeout(r, 100));
    chat = await api.getChat(id);
  }
  return chat;
}

// The chat file is created lazily so "New chat" never leaves empty files behind.
export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation<SentChat, Error, SendVars>({
    mutationFn: async ({ chatId, content, images, web, illustrate, video = false, model, signal, onDelta, onReasoning, onSources, onIllustrationFailed }) => {
      const id = chatId ?? (await api.createChat()).id;
      if (signal.aborted) {
        if (chatId === null) await api.deleteChat(id).catch(() => undefined);
        throw new DOMException("aborted", "AbortError");
      }
      // Chats are created before the first message, so the pick is stored with its own call.
      if (chatId === null && model) {
        try {
          await api.setChatModel(id, model);
        } catch (err) {
          await api.deleteChat(id).catch(() => undefined);
          throw err;
        }
      }
      await whenIdle(id, signal);
      const knownCount = chatId === null ? 0 : (qc.getQueryData<Chat>(chatKey(id))?.messages.length ?? 0);
      let received = false;
      try {
        return await api.sendMessage(id, content, {
          images,
          web,
          illustrate,
          video,
          signal,
          onSources,
          onReasoning,
          onIllustrationFailed,
          onDelta: (text) => {
            received = true;
            onDelta(text);
          },
        });
      } catch (err) {
        if (signal.aborted) {
          // Cancel on the server before polling for a partial save or deleting a brand-new chat.
          await api.cancelReply(id).catch(() => undefined);
          // Stopped before any text arrived: nothing was saved, same as a failure.
          if (received) return await savedAfterStop(id, knownCount);
        }
        // Drop the chat we just created so a failed first send leaves no empty file.
        if (chatId === null) await api.deleteChat(id).catch(() => undefined);
        throw err;
      }
    },
    onSuccess: ({ context, trial, ...chat }) => {
      // A reply the trial paid for moves the count; the last one also ends the trial, which changes what Providers allows.
      if (trial) {
        void qc.invalidateQueries({ queryKey: trialKey });
        if (trial.remaining <= 0) void qc.invalidateQueries({ queryKey: profilesKey });
      }
      qc.setQueryData(chatKey(chat.id), chat);
      void qc.invalidateQueries({ queryKey: visualsKey(chat.id) });
      if (context) qc.setQueryData(contextKey(chat.id), context);
      else void qc.invalidateQueries({ queryKey: contextKey(chat.id) });
      return qc.invalidateQueries({ queryKey: chatsKey });
    },
    onError: (err) => {
      // A 402 means the count we show is behind the server's.
      if (trialFailure(err)?.kind === "ended") {
        void qc.invalidateQueries({ queryKey: trialKey });
        void qc.invalidateQueries({ queryKey: profilesKey });
      }
      return qc.invalidateQueries({ queryKey: chatsKey });
    },
  });
}
