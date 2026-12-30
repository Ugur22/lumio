import type { Shot } from "../types";

// What is sent (or saved) when a shot is selected: its scene first, then whatever the user typed as a change to it.
export function withShot(text: string, shot: Pick<Shot, "text"> | null): string {
  if (!shot) return text;
  return text.trim() ? `${shot.text}\n${text}` : shot.text;
}
