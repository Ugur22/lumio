import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { profilesKey } from "./useProfiles";
import { trialKey } from "./useTrial";
import { trialFailure } from "../lib/trial";
import type { VideoAttachment } from "../lib/videoUploads";
import { useCharacterPicks } from "../store/characterPicks";
import { whenIdle } from "../store/proposals";
import { veilNewGeneratedMedia } from "../store/spoilers";
import type { Chat, ChatModelBody, ChatSummary, ContextInfo, IllustrationFailure, ImageUpload, SourceRef } from "../types";

export const chatsKey = ["chats"] as const;
export const archivedChatsKey = ["chats", "archived"] as const;
export const chatKey = (id: string) => ["chat", id] as const;
export const visualsKey = (id: string) => ["visuals", id] as const;
export const contextKey = (id: string) => ["context", id] as const;

export function useChatList() {
  return useQuery({ queryKey: chatsKey, queryFn: api.listChats });
}

export function useArchivedChats(enabled = true) {
  return useQuery({ queryKey: archivedChatsKey, queryFn: api.listArchivedChats, enabled });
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

export function usePinChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) => api.pinChat(id, pinned),
    onMutate: async ({ id, pinned }) => {
      await qc.cancelQueries({ queryKey: chatsKey });
      const prev = qc.getQueryData<ChatSummary[]>(chatsKey);
      if (prev) {
        const target = prev.find((c) => c.id === id);
        if (target) {
          const updated: ChatSummary = { ...target, pinned };
          const rest = prev.filter((c) => c.id !== id);
          if (pinned) {
            qc.setQueryData<ChatSummary[]>(chatsKey, [updated, ...rest]);
          } else {
            const pinnedChats = rest.filter((c) => c.pinned);
            const unpinnedChats = [...rest.filter((c) => !c.pinned), updated].sort((a, b) =>
              b.updated.localeCompare(a.updated),
            );
            qc.setQueryData<ChatSummary[]>(chatsKey, [...pinnedChats, ...unpinnedChats]);
          }
        }
      }
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(chatsKey, ctx.prev);
    },
    onSuccess: (chat) => {
      qc.setQueryData(chatKey(chat.id), chat);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: chatsKey });
    },
  });
}

export function useArchiveChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) => api.archiveChat(id, archived),
    onMutate: async ({ id, archived }) => {
      await Promise.all([qc.cancelQueries({ queryKey: chatsKey }), qc.cancelQueries({ queryKey: archivedChatsKey })]);
      const prevActive = qc.getQueryData<ChatSummary[]>(chatsKey);
      const prevArchived = qc.getQueryData<ChatSummary[]>(archivedChatsKey);
      if (archived && prevActive) {
        const target = prevActive.find((c) => c.id === id);
        qc.setQueryData<ChatSummary[]>(chatsKey, prevActive.filter((c) => c.id !== id));
        if (target && prevArchived) {
          const moved: ChatSummary = { ...target, pinned: false, archived: true, archived_at: new Date().toISOString() };
          qc.setQueryData<ChatSummary[]>(archivedChatsKey, [moved, ...prevArchived.filter((c) => c.id !== id)]);
        }
      } else if (!archived && prevArchived) {
        const target = prevArchived.find((c) => c.id === id);
        qc.setQueryData<ChatSummary[]>(archivedChatsKey, prevArchived.filter((c) => c.id !== id));
        if (target && prevActive) {
          const restored: ChatSummary = { ...target, archived: false, archived_at: null };
          const pinnedChats = prevActive.filter((c) => c.pinned);
          const unpinnedChats = [...prevActive.filter((c) => !c.pinned && c.id !== id), restored].sort((a, b) =>
            b.updated.localeCompare(a.updated),
          );
          qc.setQueryData<ChatSummary[]>(chatsKey, [...pinnedChats, ...unpinnedChats]);
        }
      }
      return { prevActive, prevArchived };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prevActive) qc.setQueryData(chatsKey, ctx.prevActive);
      if (ctx?.prevArchived) qc.setQueryData(archivedChatsKey, ctx.prevArchived);
    },
    onSuccess: (chat) => {
      qc.setQueryData(chatKey(chat.id), chat);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: chatsKey });
      void qc.invalidateQueries({ queryKey: archivedChatsKey });
    },
  });
}

export function useDeleteChat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteChat(id),
    onSuccess: (_, id) => {
      useCharacterPicks.getState().dropChat(id);
      qc.removeQueries({ queryKey: chatKey(id) });
      qc.removeQueries({ queryKey: visualsKey(id) });
      void qc.invalidateQueries({ queryKey: archivedChatsKey });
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
  videoAttachments?: VideoAttachment[];
  characterIds?: string[];
  pinCharacterIds?: string[];
  web: boolean;
  illustrate: boolean;
  video?: boolean;
  model?: ChatModelBody;
  signal: AbortSignal;
  onCreated?: (chat: Chat) => void;
  onDropped?: (chatId: string) => void;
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
// Returns a plain async sender instead of useMutation so concurrent chats never share a single mutation slot.
export function useSendMessage() {
  const qc = useQueryClient();
  return useCallback(
    async ({
      chatId,
      content,
      images,
      videoAttachments,
      characterIds,
      pinCharacterIds,
      web,
      illustrate,
      video = false,
      model,
      signal,
      onCreated,
      onDropped,
      onDelta,
      onReasoning,
      onSources,
      onIllustrationFailed,
    }: SendVars): Promise<SentChat> => {
      const finish = (sent: SentChat): SentChat => {
        const { context, trial, ...chat } = sent;
        // A reply the trial paid for moves the count; the last one also ends the trial, which changes what Providers allows.
        if (trial) {
          void qc.invalidateQueries({ queryKey: trialKey });
          if (trial.remaining <= 0) void qc.invalidateQueries({ queryKey: profilesKey });
        }
        const prevChat = qc.getQueryData<Chat>(chatKey(chat.id));
        veilNewGeneratedMedia(prevChat, chat);
        qc.setQueryData(chatKey(chat.id), chat);
        void qc.invalidateQueries({ queryKey: visualsKey(chat.id) });
        if (context) qc.setQueryData(contextKey(chat.id), context);
        else void qc.invalidateQueries({ queryKey: contextKey(chat.id) });
        void qc.invalidateQueries({ queryKey: chatsKey });
        return sent;
      };

      let created: Chat | null = null;
      if (chatId === null) {
        created = await api.createChat();
        if (signal.aborted) {
          await api.deleteChat(created.id).catch(() => undefined);
          throw new DOMException("aborted", "AbortError");
        }
        // Chats are created before the first message, so the pick is stored with its own call.
        if (model) {
          try {
            created = await api.setChatModel(created.id, model);
          } catch (err) {
            await api.deleteChat(created.id).catch(() => undefined);
            throw err;
          }
        }
        if (pinCharacterIds && pinCharacterIds.length > 0) {
          try {
            await api.setChatCharacters(created.id, pinCharacterIds);
          } catch (err) {
            await api.deleteChat(created.id).catch(() => undefined);
            throw err;
          }
        }
        qc.setQueryData(chatKey(created.id), created);
        void qc.invalidateQueries({ queryKey: chatsKey });
        onCreated?.(created);
      }

      const id = chatId ?? created!.id;
      await whenIdle(id, signal);
      const knownCount = chatId === null ? 0 : (qc.getQueryData<Chat>(chatKey(id))?.messages.length ?? 0);
      let received = false;
      let streaming = false;
      try {
        const uploadedVideoIds: string[] = [];
        if (videoAttachments && videoAttachments.length > 0) {
          for (const attachment of videoAttachments) {
            const uploaded = await api.uploadVideo(id, attachment.file, attachment.mediaType, signal);
            uploadedVideoIds.push(uploaded.id);
          }
        }
        streaming = true;
        const sent = await api.sendMessage(id, content, {
          images,
          ...(uploadedVideoIds.length > 0 && { videos: uploadedVideoIds }),
          ...(characterIds && characterIds.length > 0 && { characterIds }),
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
        return finish(sent);
      } catch (err) {
        if (signal.aborted) {
          // Cancel on the server before polling for a partial save or deleting a brand-new chat.
          if (streaming) await api.cancelReply(id).catch(() => undefined);
          // Stopped before any text arrived: nothing was saved, same as a failure.
          if (received) return finish(await savedAfterStop(id, knownCount));
        }
        // Drop the chat we just created so a failed first send leaves no empty file.
        if (created) {
          await api.deleteChat(id).catch(() => undefined);
          qc.removeQueries({ queryKey: chatKey(id) });
          onDropped?.(id);
        }
        // A 402 means the count we show is behind the server's.
        if (trialFailure(err)?.kind === "ended") {
          void qc.invalidateQueries({ queryKey: trialKey });
          void qc.invalidateQueries({ queryKey: profilesKey });
        }
        void qc.invalidateQueries({ queryKey: chatsKey });
        throw err;
      }
    },
    [qc],
  );
}
