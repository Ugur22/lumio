import { create } from "zustand";

interface ProposalState {
  working: Record<string, "generating" | "skipping" | "writing">;
  errors: Record<string, string>;
  edits: Record<string, string>;
  // The size picked on a price card, by offer id.
  sizes: Record<string, string>;
  // Overridden character ids on a price card (when the user unticks one), by offer id.
  characters: Record<string, string[]>;
  busy: Record<string, boolean>;
}

export const useProposals = create<ProposalState>(() => ({ working: {}, errors: {}, edits: {}, sizes: {}, characters: {}, busy: {} }));

export const sceneKey = (chatId: string, seq: number) => `${chatId}:${seq}`;

export function whenIdle(chatId: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (useProposals.getState().busy[chatId] && !signal.aborted) return;
      unsubscribe();
      signal.removeEventListener("abort", check);
      resolve();
    };
    const unsubscribe = useProposals.subscribe(check);
    signal.addEventListener("abort", check);
    check();
  });
}
