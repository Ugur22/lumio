export interface SavedScroll {
  top: number;
  atBottom: boolean;
}

// Remembers each chat's reading position across switches so returning doesn't jump back to the top.
export const scrollMemory = new Map<string, SavedScroll>();

export function resetScrollMemory() {
  scrollMemory.clear();
}

export function pinChatToBottom(key: string) {
  scrollMemory.delete(key);
}
