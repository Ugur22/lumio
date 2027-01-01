import type { ChatMediaItem } from "./chatMedia";

export function togglePick(picks: readonly ChatMediaItem[], item: ChatMediaItem, max: number): readonly ChatMediaItem[] {
  if (picks.some((pick) => pick.id === item.id)) return picks.filter((pick) => pick.id !== item.id);
  return picks.length >= max ? picks : [...picks, item];
}

export function pickNumbers(picks: readonly ChatMediaItem[]): ReadonlyMap<string, number> {
  return new Map(picks.map((pick, index) => [pick.id, index + 1]));
}

export type AttachScope = "chat" | "all";

export function defaultAttachScope(chatPictures: number, chatLoading: boolean): AttachScope {
  return chatPictures > 0 || chatLoading ? "chat" : "all";
}
