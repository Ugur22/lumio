import { withOfferCharacters } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { Chat, ProposedImage } from "../types";
import { useCharacters } from "./useCharacters";
import { useProposalActions } from "./useProposalActions";

// One priced offer, shared by the standalone card and the question card. `chosen` are the characters the question card
// adds to an offer that was made without any.
export function useProposal(chatId: string, offer: ProposedImage, chosen?: string[], onSaved?: (chat: Chat) => void) {
  const actions = useProposalActions(chatId);
  const working = useProposals((s) => s.working[offer.id]);
  const error = useProposals((s) => s.errors[offer.id]);
  const prompt = useProposals((s) => s.edits[offer.id]) ?? offer.prompt;
  const pickedSize = useProposals((s) => s.sizes[offer.id]);
  const pickedChars = useProposals((s) => s.characters[offer.id]);
  const hasOfferChars = (offer.character_ids?.length ?? 0) > 0 || chosen !== undefined;
  const { data: library } = useCharacters(hasOfferChars);
  const { size, price, characterIds, totalRefs } = withOfferCharacters(offer, pickedSize, chosen ?? pickedChars, library);

  const toggleCharacter = (id: string) => {
    const current = pickedChars ?? offer.character_ids ?? [];
    const next = current.includes(id) ? current.filter((c) => c !== id) : [...current, id];
    useProposals.setState((s) => ({ characters: { ...s.characters, [offer.id]: next } }));
  };

  return {
    busy: actions.busy,
    working,
    error,
    prompt,
    size,
    price,
    characterIds,
    totalRefs,
    toggleCharacter,
    generate: () => actions.generate([offer], chosen, onSaved),
    generatePair: (seq: number, afterPrompt: string, autoRunAfter: boolean) =>
      actions.generatePair(seq, offer, afterPrompt, autoRunAfter),
    skip: () => actions.skip(offer, onSaved),
  };
}
