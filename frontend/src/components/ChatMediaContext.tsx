import { createContext, useContext } from "react";
import type { Origin } from "./ImageLightbox";
import type { SaveCharacterSource } from "./SaveCharacterModal";

export interface ChatMediaActions {
  openMedia: (mediaId: string, getOrigin?: () => Origin | null) => void;
  openGallery: () => void;
  saveAsCharacter?: (source: SaveCharacterSource) => void;
}

export const ChatMediaContext = createContext<ChatMediaActions | null>(null);

export function useChatMedia() {
  return useContext(ChatMediaContext);
}
