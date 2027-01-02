import { awaitsPicture, latestQuestions } from "../lib/brainstorm";
import { editSourcesOf } from "../lib/illustrations";
import { useCharacterPicks } from "../store/characterPicks";
import type { Character, Chat, ProposedImage } from "../types";
import { useCharacters, useChatCharacters } from "./useCharacters";
import { useChat } from "./useChats";

const NO_IDS: string[] = [];

// The server prices a question card's offer without characters, so the card adds them: pinned and picked ones for a new
// picture, only picked ones for a change, since the picture being changed already shows who is in it.
export function useQuestionCharacters(chatId: string, cardId: string, offer: ProposedImage) {
  const isNew = editSourcesOf(offer).length === 0;
  const isLatest = latestQuestions(useChat(chatId).data)?.id === cardId;
  const kept = useCharacterPicks((s) => (isLatest ? s.kept[chatId] : undefined)) ?? NO_IDS;
  const picked = useCharacterPicks((s) => (isLatest ? s.picks[chatId] : undefined)) ?? NO_IDS;
  const unticked = useCharacterPicks((s) => s.unticked[cardId]) ?? NO_IDS;
  const pins = useChatCharacters(chatId, isNew);
  const pinned = isNew ? (pins.data ?? []) : [];
  const ids = [...new Set([...pinned.map((c) => c.id), ...kept, ...picked])];
  const library = useCharacters(ids.length > 0);

  // A pin made on another device can be newer than the library; it must not go missing without a word.
  const items = ids.map((id) => [...(library.data ?? []), ...pinned].find((c) => c.id === id)).filter((c): c is Character => Boolean(c));
  // Undefined leaves the offer as the server made it.
  const chosen = items.length > 0 ? items.map((c) => c.id).filter((id) => !unticked.includes(id)) : undefined;
  const missing = [...(isNew && !pins.data ? [pins] : []), ...(ids.length > 0 && !library.data ? [library] : [])];
  return {
    items,
    chosen,
    ready: missing.length === 0,
    failed: missing.some((q) => q.isError),
    retry: () => missing.forEach((q) => void q.refetch()),
    toggle: (id: string) => useCharacterPicks.getState().toggleTicked(cardId, id),
    // A refused picture also arrives as a saved chat; its card still waits, so it keeps its characters.
    onSaved: (chat: Chat) => {
      const storm = latestQuestions(chat);
      if (isLatest && !(storm?.id === cardId && awaitsPicture(chat, storm))) useCharacterPicks.getState().spend(chatId, cardId, chosen ?? NO_IDS);
    },
  };
}
