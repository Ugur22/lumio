import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { Character, CharacterCreateBody, CharacterImageAddBody, CharacterUpdateBody } from "../types";

export const MAX_CHARACTER_IMAGES = 4;
export const charactersKey = ["characters"] as const;
export const chatCharactersKey = (chatId: string) => ["chat-characters", chatId] as const;

export function useCharacters(enabled = true) {
  return useQuery({
    queryKey: charactersKey,
    queryFn: api.listCharacters,
    enabled,
  });
}

export function useChatCharacters(chatId: string | null, enabled = true) {
  return useQuery({
    queryKey: chatCharactersKey(chatId ?? ""),
    queryFn: () => api.getChatCharacters(chatId as string),
    enabled: enabled && chatId !== null,
  });
}

export function useCharacterActions() {
  const qc = useQueryClient();

  const syncCharacter = (updated: Character) => {
    qc.setQueryData<Character[]>(charactersKey, (list) => {
      if (!list) return [updated];
      const exists = list.some((c) => c.id === updated.id);
      return exists ? list.map((c) => (c.id === updated.id ? updated : c)) : [updated, ...list];
    });
    void qc.invalidateQueries({ queryKey: ["chat-characters"] });
  };

  const create = useMutation({
    mutationFn: (body: CharacterCreateBody) => api.createCharacter(body),
    onSuccess: (created) => {
      syncCharacter(created);
      void qc.invalidateQueries({ queryKey: charactersKey });
    },
  });

  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: CharacterUpdateBody }) => api.updateCharacter(id, body),
    onSuccess: (updated) => {
      syncCharacter(updated);
      void qc.invalidateQueries({ queryKey: charactersKey });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCharacter(id),
    onSuccess: (_, id) => {
      qc.setQueryData<Character[]>(charactersKey, (list) => list?.filter((c) => c.id !== id));
      void qc.invalidateQueries({ queryKey: charactersKey });
      void qc.invalidateQueries({ queryKey: ["chat-characters"] });
    },
  });

  const addImages = useMutation({
    mutationFn: ({ id, body }: { id: string; body: CharacterImageAddBody }) => api.addCharacterImages(id, body),
    onSuccess: (updated) => {
      syncCharacter(updated);
      void qc.invalidateQueries({ queryKey: charactersKey });
    },
  });

  const removeImage = useMutation({
    mutationFn: ({ id, imageId }: { id: string; imageId: string }) => api.deleteCharacterImage(id, imageId),
    onSuccess: (updated) => {
      syncCharacter(updated);
      void qc.invalidateQueries({ queryKey: charactersKey });
    },
  });

  const setPinned = useMutation({
    mutationFn: ({ chatId, characterIds }: { chatId: string; characterIds: string[] }) =>
      api.setChatCharacters(chatId, characterIds),
    onSuccess: (pinned, { chatId }) => {
      qc.setQueryData(chatCharactersKey(chatId), pinned);
    },
  });

  return { create, update, remove, addImages, removeImage, setPinned };
}
