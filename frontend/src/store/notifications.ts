import { create } from "zustand";
import { USER_STORAGE_PREFIX } from "../lib/auth";
import type { Chat } from "../types";

export interface ReadyNotice {
  id: string;
  chatId: string;
  title: string;
  label: string;
}

const TOAST_MS = 5000;
const MAX_TOASTS = 3;
const UNREAD_KEY = `${USER_STORAGE_PREFIX}unread`;

let audioCtx: AudioContext | null = null;

function loadUnread(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(UNREAD_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const id of parsed) {
      if (typeof id === "string" && id) out[id] = true;
    }
    return out;
  } catch {
    return {};
  }
}

function saveUnread(unread: Record<string, boolean>) {
  try {
    const ids = Object.keys(unread).filter((id) => unread[id]);
    if (ids.length === 0) localStorage.removeItem(UNREAD_KEY);
    else localStorage.setItem(UNREAD_KEY, JSON.stringify(ids));
  } catch {
    // Storage may be unavailable in private browsing or full; keep working in memory.
  }
}

// Synthesizes a soft, two-note sine chime without bundling audio assets; no-ops if Web Audio is unavailable or blocked.
export function playReadyChime() {
  if (typeof window === "undefined") return;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  try {
    audioCtx ??= new Ctor();
    if (audioCtx.state === "suspended") void audioCtx.resume();
    const now = audioCtx.currentTime;
    const notes: [number, number][] = [
      [659.25, 0], // E5
      [987.77, 0.09], // B5
    ];
    for (const [freq, offset] of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.05, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.24);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.25);
    }
  } catch {
    // Autoplay policies or headless environments may refuse audio; fail silently.
  }
}

export function readyLabelFor(chat: Chat): string {
  const last = chat.messages[chat.messages.length - 1];
  if (last?.role === "assistant") {
    if ((last.videos?.length ?? 0) > 0) return "Video ready";
    if ((last.images?.length ?? 0) > 0) return "Image ready";
  }
  return "Reply ready";
}

interface NotificationState {
  activeChatId: string | null;
  items: ReadyNotice[];
  unread: Record<string, boolean>;
  setActiveChat: (chatId: string | null) => void;
  markActiveRead: () => void;
  notifyReady: (chatId: string, title: string, label?: string) => void;
  dismiss: (id: string) => void;
  clearChat: (chatId: string) => void;
  pruneUnread: (existingIds: string[]) => void;
  clear: () => void;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let seq = 0;

function clearTimer(id: string) {
  const t = timers.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    timers.delete(id);
  }
}

export const useNotifications = create<NotificationState>((set, get) => ({
  activeChatId: null,
  items: [],
  unread: loadUnread(),
  setActiveChat: (chatId) => {
    const hidden = typeof document !== "undefined" && document.hidden;
    if (hidden) {
      set({ activeChatId: chatId });
      return;
    }
    const stale = chatId ? get().items.filter((i) => i.chatId === chatId) : [];
    stale.forEach((i) => clearTimer(i.id));
    set((s) => {
      if (!chatId) return { activeChatId: null };
      const unread = { ...s.unread };
      if (unread[chatId]) {
        delete unread[chatId];
        saveUnread(unread);
      }
      return {
        activeChatId: chatId,
        unread,
        items: s.items.filter((i) => i.chatId !== chatId),
      };
    });
  },
  markActiveRead: () => {
    const chatId = get().activeChatId;
    if (!chatId) return;
    if (typeof document !== "undefined" && document.hidden) return;
    get().clearChat(chatId);
  },
  notifyReady: (chatId, title, label = "Reply ready") => {
    const isViewing = get().activeChatId === chatId;
    const hidden = typeof document !== "undefined" && document.hidden;
    if (isViewing && !hidden) return;

    playReadyChime();
    const id = `ready:${++seq}`;
    const existing = get().items.filter((i) => i.chatId === chatId);
    existing.forEach((i) => clearTimer(i.id));

    set((s) => {
      const next = [...s.items.filter((i) => i.chatId !== chatId), { id, chatId, title: title || "Chat", label }];
      const trimmed = next.slice(-MAX_TOASTS);
      for (const dropped of next.slice(0, Math.max(0, next.length - MAX_TOASTS))) clearTimer(dropped.id);
      const unread = s.unread[chatId] ? s.unread : { ...s.unread, [chatId]: true };
      if (!s.unread[chatId]) saveUnread(unread);
      return { items: trimmed, unread };
    });

    timers.set(
      id,
      setTimeout(() => {
        timers.delete(id);
        set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
      }, TOAST_MS),
    );
  },
  dismiss: (id) => {
    clearTimer(id);
    set((s) => ({ items: s.items.filter((i) => i.id !== id) }));
  },
  clearChat: (chatId) => {
    get()
      .items.filter((i) => i.chatId === chatId)
      .forEach((i) => clearTimer(i.id));
    set((s) => {
      const unread = { ...s.unread };
      if (unread[chatId]) {
        delete unread[chatId];
        saveUnread(unread);
      }
      return { unread, items: s.items.filter((i) => i.chatId !== chatId) };
    });
  },
  pruneUnread: (existingIds) => {
    const known = new Set(existingIds);
    set((s) => {
      const keys = Object.keys(s.unread);
      const stale = keys.filter((id) => !known.has(id));
      if (stale.length === 0) return s;
      const unread = { ...s.unread };
      stale.forEach((id) => delete unread[id]);
      saveUnread(unread);
      return { unread };
    });
  },
  clear: () => {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    saveUnread({});
    set({ activeChatId: null, items: [], unread: {} });
  },
}));
