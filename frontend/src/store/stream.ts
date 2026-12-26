import { create } from "zustand";
import type { IllustrationFailure, SourceRef } from "../types";

// A discriminated union, so consumers can match it exhaustively. "Succeeded" is `pending: null`:
// the saved chat then supplies the reply.
// `images` are object URLs for the thumbnails; the store owns them from `start` and revokes them on clear.
export type Pending = { text: string; chatId: string | null; images: string[]; illustrate: boolean; confirm?: boolean } & (
  | { status: "thinking" }
  | { status: "streaming"; reply: string }
  // `notice` marks a message that is guidance rather than a fault (the free trial), so it is not worded "Failed".
  | { status: "error"; error: string; notice?: boolean; busy?: boolean }
);

interface StreamState {
  pending: Pending | null;
  // What the server read for the turn in flight; the saved message takes over once it is done.
  sources: SourceRef[];
  notes: string[];
  query: string | null;
  // Failed illustrations of the turn just sent. They outlive `clear` (the saved chat replaces the
  // pending turn) and go away on the next send or when the chat changes. `failuresChatId` is null
  // until the chat is known.
  failures: IllustrationFailure[];
  failuresChatId: string | null;
  // Reasoning is shown live and never saved. Like failures it outlives `clear` for the turn just sent, tied to the
  // chat, and goes away on the next send or when the chat changes.
  reasoning: string;
  reasoningChatId: string | null;
  // When the send started and when the first reply text was shown (ms since the epoch); they give "Thought for Ns".
  startedAt: number | null;
  textAt: number | null;
  addReasoning: (text: string) => void;
  settleReasoning: (chatId: string) => void;
  clearReasoning: () => void;
  addFailure: (failure: IllustrationFailure) => void;
  settleFailures: (chatId: string) => void;
  clearFailures: () => void;
  start: (chatId: string | null, text: string, images?: string[], illustrate?: boolean, confirm?: boolean) => void;
  setReply: (reply: string) => void;
  setSources: (sources: SourceRef[], notes: string[], query?: string | null) => void;
  fail: (error: string, notice?: boolean, busy?: boolean) => void;
  clear: () => void;
}

// Lives outside App so per-frame reply updates re-render only the components that select `pending`.
function revoke(pending: Pending | null) {
  pending?.images.forEach((url) => URL.revokeObjectURL(url));
}

export const useStream = create<StreamState>((set, get) => ({
  pending: null,
  sources: [],
  notes: [],
  query: null,
  failures: [],
  failuresChatId: null,
  reasoning: "",
  reasoningChatId: null,
  startedAt: null,
  textAt: null,
  addReasoning: (text) => set((s) => (s.pending && s.pending.status !== "error" ? { reasoning: s.reasoning + text } : s)),
  settleReasoning: (chatId) => set((s) => (s.reasoning ? { reasoningChatId: chatId } : s)),
  // A turn still in flight keeps its reasoning when the reader looks at another chat; the next send resets it.
  clearReasoning: () => set((s) => (s.pending ? s : { reasoning: "", reasoningChatId: null, startedAt: null, textAt: null })),
  addFailure: (failure) => set((s) => (s.pending ? { failures: [...s.failures, failure] } : s)),
  settleFailures: (chatId) => set((s) => (s.failures.length ? { failuresChatId: chatId } : s)),
  clearFailures: () => set({ failures: [], failuresChatId: null }),
  start: (chatId, text, images = [], illustrate = true, confirm = false) => {
    revoke(get().pending);
    set({
      pending: { text, chatId, images, illustrate, ...(confirm && { confirm }), status: "thinking" },
      sources: [],
      notes: [],
      query: null,
      failures: [],
      failuresChatId: chatId,
      reasoning: "",
      reasoningChatId: chatId,
      startedAt: Date.now(),
      textAt: null,
    });
  },
  setSources: (sources, notes, query = null) => set((s) => (s.pending ? { sources, notes, query } : s)),
  // A failed turn keeps showing its error; a late frame must not turn it back into a reply.
  setReply: (reply) =>
    set((s) =>
      s.pending && s.pending.status !== "error"
        ? { pending: { ...s.pending, status: "streaming", reply }, textAt: s.textAt ?? (reply ? Date.now() : null) }
        : s,
    ),
  fail: (error, notice = false, busy = false) =>
    set((s) =>
      s.pending
        ? { pending: { text: s.pending.text, chatId: s.pending.chatId, images: s.pending.images, illustrate: s.pending.illustrate, status: "error", error, ...(notice && { notice }), ...(busy && { busy }) } }
        : s,
    ),
  clear: () => {
    revoke(get().pending);
    set({ pending: null, sources: [], notes: [], query: null });
  },
}));
