import { create } from "zustand";

// Work on price cards, by image id. Kept outside the cards so it survives switching chats while a picture is being made.
interface ProposalState {
  working: Record<string, "generating" | "skipping">;
  errors: Record<string, string>;
  // Chats with a request in flight: the server handles one change per chat at a time.
  busy: Record<string, boolean>;
}

export const useProposals = create<ProposalState>(() => ({ working: {}, errors: {}, busy: {} }));

// Resolves once the chat has no picture in the making (or on Stop), so a message sent meanwhile waits instead of being refused.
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
