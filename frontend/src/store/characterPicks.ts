import { create } from "zustand";
import type { PicksGoTo } from "../lib/brainstorm";
import { toggleId } from "../lib/toggleId";

type ChatOrDraftKey = string;
type QuestionCardId = string;
type IdsByKey = Record<string, string[]>;

interface CharacterPicksState {
  picks: Record<ChatOrDraftKey, string[]>;
  inFlight: Record<ChatOrDraftKey, string[]>;
  heldForCard: Record<ChatOrDraftKey, string[]>;
  untickedByCard: Record<QuestionCardId, string[]>;
  toggle: (key: ChatOrDraftKey, id: string) => void;
  settleCard: (key: ChatOrDraftKey, cardId: QuestionCardId, used: readonly string[]) => void;
  holdSent: (key: ChatOrDraftKey) => void;
  settleSent: (key: ChatOrDraftKey, to: PicksGoTo) => void;
  restoreSent: (key: ChatOrDraftKey) => void;
  move: (from: ChatOrDraftKey, to: ChatOrDraftKey) => void;
  toggleTicked: (cardId: QuestionCardId, id: string) => void;
  dropChat: (key: ChatOrDraftKey) => void;
  clearAll: () => void;
}

const EMPTY = { picks: {}, inFlight: {}, heldForCard: {}, untickedByCard: {} };

const withIds = (record: IdsByKey, key: string, ids: string[]): IdsByKey => {
  const next = { ...record };
  if (ids.length > 0) next[key] = ids;
  else delete next[key];
  return next;
};

const joined = (a: readonly string[] = [], b: readonly string[] = []) => [...new Set([...a, ...b])];

export const useCharacterPicks = create<CharacterPicksState>((set) => ({
  ...EMPTY,
  toggle: (key, id) => set((s) => ({ picks: withIds(s.picks, key, toggleId(s.picks[key], id)) })),
  settleCard: (key, cardId, used) =>
    set((s) => ({
      picks: withIds(s.picks, key, (s.picks[key] ?? []).filter((id) => !used.includes(id))),
      heldForCard: withIds(s.heldForCard, key, []),
      untickedByCard: withIds(s.untickedByCard, cardId, []),
    })),
  holdSent: (key) => set((s) => ({ inFlight: withIds(s.inFlight, key, s.picks[key] ?? []), picks: withIds(s.picks, key, []) })),
  settleSent: (key, to) =>
    set((s) => ({
      inFlight: withIds(s.inFlight, key, []),
      picks: to === "composer" ? withIds(s.picks, key, joined(s.inFlight[key], s.picks[key])) : s.picks,
      heldForCard: withIds(s.heldForCard, key, to === "card" ? joined(s.heldForCard[key], s.inFlight[key]) : []),
    })),
  restoreSent: (key) =>
    set((s) => ({ inFlight: withIds(s.inFlight, key, []), picks: withIds(s.picks, key, joined(s.inFlight[key], s.picks[key])) })),
  move: (from, to) =>
    set((s) => {
      if (from === to) return s;
      const moved = (record: IdsByKey) => withIds(withIds(record, to, joined(record[from], record[to])), from, []);
      return { picks: moved(s.picks), inFlight: moved(s.inFlight) };
    }),
  toggleTicked: (cardId, id) =>
    set((s) => ({ untickedByCard: withIds(s.untickedByCard, cardId, toggleId(s.untickedByCard[cardId], id)) })),
  dropChat: (key) =>
    set((s) => ({ picks: withIds(s.picks, key, []), inFlight: withIds(s.inFlight, key, []), heldForCard: withIds(s.heldForCard, key, []) })),
  clearAll: () => set({ ...EMPTY }),
}));
