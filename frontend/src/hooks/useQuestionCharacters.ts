import { cardStillWaits, latestQuestions } from "../lib/brainstorm";
import { editSourcesOf } from "../lib/illustrations";
import { useCharacterPicks } from "../store/characterPicks";
import type { Character, Chat, ProposedImage } from "../types";
import { useCharacters, useChatCharacters } from "./useCharacters";
import { useChat } from "./useChats";

const NO_IDS: string[] = [];

const startingIds = (isNewPicture: boolean, pinned: Character[], picked: string[]) =>
  [...new Set(isNewPicture ? [...pinned.map((c) => c.id), ...picked] : picked)];

const findInLibraryOrPins = (id: string, library: Character[] = [], pinned: Character[] = []) =>
  library.find((c) => c.id === id) ?? pinned.find((c) => c.id === id);

export function useQuestionCharacters(chatId: string, cardId: string, offer: ProposedImage) {
  const isNewPicture = editSourcesOf(offer).length === 0;
  const isLatest = latestQuestions(useChat(chatId).data)?.id === cardId;
  const heldForCard = useCharacterPicks((s) => (isLatest ? s.heldForCard[chatId] : undefined)) ?? NO_IDS;
  const picked = useCharacterPicks((s) => (isLatest ? s.picks[chatId] : undefined)) ?? NO_IDS;
  const unticked = useCharacterPicks((s) => s.untickedByCard[cardId]) ?? NO_IDS;
  const pins = useChatCharacters(chatId, isNewPicture);
  const ids = startingIds(isNewPicture, pins.data ?? [], [...heldForCard, ...picked]);
  const library = useCharacters(ids.length > 0);

  const items = ids.map((id) => findInLibraryOrPins(id, library.data, pins.data)).filter((c): c is Character => Boolean(c));
  const chosen = items.length > 0 ? items.map((c) => c.id).filter((id) => !unticked.includes(id)) : undefined;
  const missing = [...(isNewPicture && !pins.data ? [pins] : []), ...(ids.length > 0 && !library.data ? [library] : [])];
  return {
    items,
    chosen,
    ready: missing.length === 0,
    failed: missing.some((q) => q.isError),
    retry: () => missing.forEach((q) => void q.refetch()),
    toggle: (id: string) => useCharacterPicks.getState().toggleTicked(cardId, id),
    onSaved: (chat: Chat) => {
      if (isLatest && !cardStillWaits(chat, cardId)) useCharacterPicks.getState().settleCard(chatId, cardId, chosen ?? NO_IDS);
    },
  };
}
