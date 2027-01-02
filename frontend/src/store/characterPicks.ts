import { create } from "zustand";
import type { PicksGoTo } from "../lib/brainstorm";

type IdsByKey = Record<string, string[]>;

interface CharacterPicksState {
  // Characters picked in the composer, by chat id or draft key. Pinned ones are kept by the server instead.
  picks: IdsByKey;
  // Picks of the message in flight: whether they are still needed is only known once its reply is in.
  sent: IdsByKey;
  // Picks for the newest question card that went out with another message meanwhile, by chat id.
  kept: IdsByKey;
  // Characters unticked on a question card, by the card's id: its offer gets a new id with every description.
  unticked: IdsByKey;
  toggle: (key: string, id: string) => void;
  // The card's picture is made or turned down. A character left out of it stays picked for the next message.
  spend: (key: string, cardId: string, used: readonly string[]) => void;
  holdSent: (key: string) => void;
  settleSent: (key: string, to: PicksGoTo) => void;
  // A failed send settles nothing, so its picks simply return to the composer.
  restoreSent: (key: string) => void;
  // A chat's key changes when its first message gives it an id, and back when that send fails.
  move: (from: string, to: string) => void;
  toggleTicked: (cardId: string, id: string) => void;
  dropChat: (key: string) => void;
  clearAll: () => void;
}

const EMPTY = { picks: {}, sent: {}, kept: {}, unticked: {} };

const withIds = (record: IdsByKey, key: string, ids: string[]): IdsByKey => {
  const next = { ...record };
  if (ids.length > 0) next[key] = ids;
  else delete next[key];
  return next;
};

const toggled = (ids: readonly string[] = [], id: string) =>
  ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];

const joined = (a: readonly string[] = [], b: readonly string[] = []) => [...new Set([...a, ...b])];

export const useCharacterPicks = create<CharacterPicksState>((set) => ({
  ...EMPTY,
  toggle: (key, id) => set((s) => ({ picks: withIds(s.picks, key, toggled(s.picks[key], id)) })),
  spend: (key, cardId, used) =>
    set((s) => ({
      picks: withIds(s.picks, key, (s.picks[key] ?? []).filter((id) => !used.includes(id))),
      kept: withIds(s.kept, key, []),
      unticked: withIds(s.unticked, cardId, []),
    })),
  holdSent: (key) => set((s) => ({ sent: withIds(s.sent, key, s.picks[key] ?? []), picks: withIds(s.picks, key, []) })),
  settleSent: (key, to) =>
    set((s) => ({
      sent: withIds(s.sent, key, []),
      picks: to === "composer" ? withIds(s.picks, key, joined(s.sent[key], s.picks[key])) : s.picks,
      kept: withIds(s.kept, key, to === "card" ? joined(s.kept[key], s.sent[key]) : []),
    })),
  restoreSent: (key) =>
    set((s) => ({ sent: withIds(s.sent, key, []), picks: withIds(s.picks, key, joined(s.sent[key], s.picks[key])) })),
  move: (from, to) =>
    set((s) => {
      if (from === to) return s;
      const moved = (record: IdsByKey) => withIds(withIds(record, to, joined(record[from], record[to])), from, []);
      return { picks: moved(s.picks), sent: moved(s.sent) };
    }),
  toggleTicked: (cardId, id) =>
    set((s) => ({ unticked: withIds(s.unticked, cardId, toggled(s.unticked[cardId], id)) })),
  dropChat: (key) =>
    set((s) => ({ picks: withIds(s.picks, key, []), sent: withIds(s.sent, key, []), kept: withIds(s.kept, key, []) })),
  clearAll: () => set({ ...EMPTY }),
}));
