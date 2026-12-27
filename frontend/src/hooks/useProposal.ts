import { withSize } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";
import { useProposalActions } from "./useProposalActions";

// One priced offer, shared by the standalone card and the question card.
export function useProposal(chatId: string, offer: ProposedImage) {
  const actions = useProposalActions(chatId);
  const working = useProposals((s) => s.working[offer.id]);
  const error = useProposals((s) => s.errors[offer.id]);
  const prompt = useProposals((s) => s.edits[offer.id]) ?? offer.prompt;
  const { size, price } = withSize(offer, useProposals((s) => s.sizes[offer.id]));
  return {
    busy: actions.busy,
    working,
    error,
    prompt,
    size,
    price,
    generate: () => actions.generate([offer]),
    generatePair: (seq: number, afterPrompt: string, autoRunAfter: boolean) =>
      actions.generatePair(seq, offer, afterPrompt, autoRunAfter),
    skip: () => actions.skip(offer),
  };
}
