import { useMemo, useState } from "react";
import type { SaveCharacterSource } from "../components/SaveCharacterModal";
import { useCharacterActions, useCharacters, useChatCharacters } from "./useCharacters";

export function useCharacterWorkspace(currentId: string | null, enabled: boolean) {
  const [charactersOpen, setCharactersOpen] = useState(false);
  const [savingCharacter, setSavingCharacter] = useState<SaveCharacterSource | null>(null);
  // Draft pins live in memory until the first message creates the chat on the server.
  const [draftPins, setDraftPins] = useState<string[]>([]);
  const library = useCharacters(enabled);
  const chatPins = useChatCharacters(currentId, enabled);
  const actions = useCharacterActions();

  const pinnedIds = useMemo(
    () => (currentId ? (Array.isArray(chatPins.data) ? chatPins.data : []).map((c) => c.id) : draftPins),
    [currentId, chatPins.data, draftPins],
  );

  function togglePin(id: string) {
    const next = pinnedIds.includes(id) ? pinnedIds.filter((c) => c !== id) : [...pinnedIds, id];
    if (currentId) {
      actions.setPinned.mutate({ chatId: currentId, characterIds: next });
    } else {
      setDraftPins(next);
    }
  }

  return {
    characters: library.data ?? [],
    pinnedIds,
    draftPins,
    clearDraftPins: () => setDraftPins([]),
    togglePin,
    charactersOpen,
    openCharacters: () => setCharactersOpen(true),
    closeCharacters: () => setCharactersOpen(false),
    savingCharacter,
    openSaveCharacter: setSavingCharacter,
    closeSaveCharacter: () => setSavingCharacter(null),
  };
}
