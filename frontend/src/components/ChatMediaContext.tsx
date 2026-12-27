import { createContext, useContext } from "react";
import type { Origin } from "./ImageLightbox";

export interface ChatMediaActions {
  openMedia: (mediaId: string, getOrigin?: () => Origin | null) => void;
  openGallery: () => void;
}

export const ChatMediaContext = createContext<ChatMediaActions | null>(null);

export function useChatMedia() {
  return useContext(ChatMediaContext);
}
