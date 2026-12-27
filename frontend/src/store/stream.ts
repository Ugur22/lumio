import { create } from "zustand";
import type { IllustrationFailure, SourceRef } from "../types";

// A discriminated union, so consumers can match it exhaustively. "Succeeded" is `pending: null`:
// the saved chat then supplies the reply.
// `images` and `videos` are object URLs for the thumbnails; the store owns them from `start` and revokes them on clear/drop.
export type Pending = { text: string; chatId: string | null; images: string[]; videos?: string[]; illustrate: boolean; confirm?: boolean } & (
  | { status: "thinking" }
  | { status: "streaming"; reply: string }
  // `notice` marks a message that is guidance rather than a fault (the free trial), so it is not worded "Failed".
  | { status: "error"; error: string; notice?: boolean; busy?: boolean }
);

export interface ChatStream {
  pending: Pending | null;
  // What the server read for the turn in flight; the saved message takes over once it is done.
  sources: SourceRef[];
  notes: string[];
  query: string | null;
  // Failed illustrations of the turn just sent. They outlive `clear` (the saved chat replaces the
  // pending turn) and go away on the next send or when leaving the chat.
  failures: IllustrationFailure[];
  // Reasoning is shown live and never saved. Like failures it outlives `clear` for the turn just sent,
  // and goes away on the next send or when leaving the chat.
  reasoning: string;
  // When the send started and when the first reply text was shown (ms since the epoch); they give "Thought for Ns".
  startedAt: number | null;
  textAt: number | null;
}

export const DRAFT_KEY = "__draft__";
export const streamKeyFor = (chatId: string | null, draftKey = DRAFT_KEY) => chatId ?? draftKey;

export function isActiveStream(entry: ChatStream | undefined): boolean {
  return Boolean(entry?.pending && entry.pending.status !== "error");
}

interface StreamState {
  streams: Record<string, ChatStream>;
  start: (key: string, chatId: string | null, text: string, images?: string[], illustrate?: boolean, confirm?: boolean, videos?: string[]) => void;
  bind: (fromKey: string, toKey: string, chatId: string | null) => void;
  setReply: (key: string, reply: string) => void;
  setSources: (key: string, sources: SourceRef[], notes: string[], query?: string | null) => void;
  addReasoning: (key: string, text: string) => void;
  addFailure: (key: string, failure: IllustrationFailure) => void;
  fail: (key: string, error: string, notice?: boolean, busy?: boolean) => void;
  // Ends the in-flight turn for `key`, keeping settled failures/reasoning until the next send or chat switch.
  clear: (key: string) => void;
  // Clears settled failures/reasoning when leaving a chat; leaves an in-flight turn untouched.
  clearSettled: (key: string) => void;
  // Removes all stream state for `key` (deleting a chat, dismissing a 409 busy error, discarding an empty draft).
  drop: (key: string) => void;
  clearAll: () => void;
}

// Lives outside App so per-frame reply updates re-render only the chat subscribing to its own key.
function revoke(pending: Pending | null | undefined) {
  if (typeof URL.revokeObjectURL !== "function") return;
  pending?.images.forEach((url) => url && URL.revokeObjectURL(url));
  pending?.videos?.forEach((url) => url && URL.revokeObjectURL(url));
}

function without(streams: Record<string, ChatStream>, key: string): Record<string, ChatStream> {
  const rest = { ...streams };
  delete rest[key];
  return rest;
}

export const useStream = create<StreamState>((set, get) => ({
  streams: {},
  start: (key, chatId, text, images = [], illustrate = true, confirm = false, videos = []) => {
    revoke(get().streams[key]?.pending);
    set((s) => ({
      streams: {
        ...s.streams,
        [key]: {
          pending: {
            text,
            chatId,
            images,
            ...(videos.length > 0 && { videos }),
            illustrate,
            ...(confirm && { confirm }),
            status: "thinking",
          },
          sources: [],
          notes: [],
          query: null,
          failures: [],
          reasoning: "",
          startedAt: Date.now(),
          textAt: null,
        },
      },
    }));
  },
  bind: (fromKey, toKey, chatId) =>
    set((s) => {
      const entry = s.streams[fromKey];
      if (!entry) return s;
      if (fromKey !== toKey) revoke(s.streams[toKey]?.pending);
      const next: ChatStream = entry.pending ? { ...entry, pending: { ...entry.pending, chatId } } : entry;
      const base = fromKey === toKey ? s.streams : without(s.streams, fromKey);
      return { streams: { ...base, [toKey]: next } };
    }),
  // A failed turn keeps showing its error; a late frame must not turn it back into a reply.
  setReply: (key, reply) =>
    set((s) => {
      const entry = s.streams[key];
      if (!entry?.pending || entry.pending.status === "error") return s;
      return {
        streams: {
          ...s.streams,
          [key]: {
            ...entry,
            pending: { ...entry.pending, status: "streaming", reply },
            textAt: entry.textAt ?? (reply ? Date.now() : null),
          },
        },
      };
    }),
  setSources: (key, sources, notes, query = null) =>
    set((s) => {
      const entry = s.streams[key];
      if (!entry?.pending) return s;
      return { streams: { ...s.streams, [key]: { ...entry, sources, notes, query } } };
    }),
  addReasoning: (key, text) =>
    set((s) => {
      const entry = s.streams[key];
      if (!entry?.pending || entry.pending.status === "error") return s;
      return { streams: { ...s.streams, [key]: { ...entry, reasoning: entry.reasoning + text } } };
    }),
  addFailure: (key, failure) =>
    set((s) => {
      const entry = s.streams[key];
      if (!entry?.pending) return s;
      return { streams: { ...s.streams, [key]: { ...entry, failures: [...entry.failures, failure] } } };
    }),
  fail: (key, error, notice = false, busy = false) =>
    set((s) => {
      const entry = s.streams[key];
      if (!entry?.pending) return s;
      return {
        streams: {
          ...s.streams,
          [key]: {
            ...entry,
            pending: {
              text: entry.pending.text,
              chatId: entry.pending.chatId,
              images: entry.pending.images,
              ...(entry.pending.videos && { videos: entry.pending.videos }),
              illustrate: entry.pending.illustrate,
              status: "error",
              error,
              ...(notice && { notice }),
              ...(busy && { busy }),
            },
          },
        },
      };
    }),
  clear: (key) => {
    const entry = get().streams[key];
    if (!entry) return;
    revoke(entry.pending);
    set((s) => {
      const cur = s.streams[key];
      if (!cur) return s;
      if (!cur.failures.length && !cur.reasoning) return { streams: without(s.streams, key) };
      return {
        streams: {
          ...s.streams,
          [key]: { ...cur, pending: null, sources: [], notes: [], query: null },
        },
      };
    });
  },
  clearSettled: (key) =>
    set((s) => {
      const entry = s.streams[key];
      if (!entry || entry.pending) return s;
      return { streams: without(s.streams, key) };
    }),
  drop: (key) => {
    const entry = get().streams[key];
    if (!entry) return;
    revoke(entry.pending);
    set((s) => (s.streams[key] ? { streams: without(s.streams, key) } : s));
  },
  clearAll: () => {
    for (const entry of Object.values(get().streams)) revoke(entry.pending);
    set({ streams: {} });
  },
}));
