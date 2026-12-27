import { create } from "zustand";
import type { Chat } from "../types";

const STORAGE_KEY = "lumio-media-spoilers";
const MAX_VEILED = 500;

interface PersistedState {
  enabled: boolean;
  veiled: string[];
}

function loadState(): { enabled: boolean; veiled: Record<string, true> } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: true, veiled: {} };
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const enabled = typeof parsed.enabled === "boolean" ? parsed.enabled : true;
    const veiled: Record<string, true> = {};
    if (Array.isArray(parsed.veiled)) {
      for (const id of parsed.veiled.slice(-MAX_VEILED)) {
        if (typeof id === "string" && id) veiled[id] = true;
      }
    }
    return { enabled, veiled };
  } catch {
    return { enabled: true, veiled: {} };
  }
}

function saveState(enabled: boolean, veiled: Record<string, true>) {
  try {
    const ids = Object.keys(veiled).slice(-MAX_VEILED);
    const payload: PersistedState = { enabled, veiled: ids };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* persisting is best effort */
  }
}

function assistantMediaIds(chat: Chat | undefined): Set<string> {
  const ids = new Set<string>();
  if (!chat || !Array.isArray(chat.messages)) return ids;
  for (const msg of chat.messages) {
    if (msg.role !== "assistant") continue;
    for (const img of msg.images ?? []) ids.add(img.id);
    for (const vid of msg.videos ?? []) ids.add(vid.id);
  }
  return ids;
}

interface SpoilerStore {
  enabled: boolean;
  veiled: Record<string, true>;
  setEnabled: (enabled: boolean) => void;
  toggleEnabled: () => void;
  veilIds: (ids: string[]) => void;
  reveal: (id: string) => void;
  reset: (enabled?: boolean) => void;
}

const initial = loadState();

export const useSpoilers = create<SpoilerStore>((set) => ({
  enabled: initial.enabled,
  veiled: initial.veiled,
  setEnabled: (enabled) =>
    set((s) => {
      saveState(enabled, s.veiled);
      return { enabled };
    }),
  toggleEnabled: () =>
    set((s) => {
      const enabled = !s.enabled;
      saveState(enabled, s.veiled);
      return { enabled };
    }),
  veilIds: (ids) =>
    set((s) => {
      if (!s.enabled || ids.length === 0) return s;
      const next: Record<string, true> = { ...s.veiled };
      let changed = false;
      for (const id of ids) {
        if (id && !next[id]) {
          next[id] = true;
          changed = true;
        }
      }
      if (!changed) return s;
      const keys = Object.keys(next);
      const trimmed =
        keys.length > MAX_VEILED
          ? Object.fromEntries(keys.slice(-MAX_VEILED).map((k) => [k, true as const]))
          : next;
      saveState(s.enabled, trimmed);
      return { veiled: trimmed };
    }),
  reveal: (id) =>
    set((s) => {
      if (!s.veiled[id]) return s;
      const next = { ...s.veiled };
      delete next[id];
      saveState(s.enabled, next);
      return { veiled: next };
    }),
  reset: (enabled = true) => {
    saveState(enabled, {});
    set({ enabled, veiled: {} });
  },
}));

// Diffs assistant-generated images and videos before vs after a generation call so only brand-new media gets veiled.
export function veilNewGeneratedMedia(prevChat: Chat | undefined, nextChat: Chat): string[] {
  const before = assistantMediaIds(prevChat);
  const added: string[] = [];
  for (const id of assistantMediaIds(nextChat)) {
    if (!before.has(id)) added.push(id);
  }
  if (added.length > 0) useSpoilers.getState().veilIds(added);
  return added;
}

export function useIsMediaVeiled(mediaId: string | undefined): boolean {
  return useSpoilers((s) => Boolean(mediaId && s.enabled && s.veiled[mediaId]));
}
