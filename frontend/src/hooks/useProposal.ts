import { withOfferCharacters } from "../lib/illustrations";
import { toggleId } from "../lib/toggleId";
import { useProposals } from "../store/proposals";
import type { Chat, ProposedImage } from "../types";
import { useCharacters } from "./useCharacters";
import { useProposalActions } from "./useProposalActions";

export interface CharacterOverride {
  chosen?: string[];
  toggle: (id: string) => void;
  onSaved: (chat: Chat) => void;
}

// One priced offer, shared by the standalone card and the question card.
export function useProposal(chatId: string, offer: ProposedImage, override?: CharacterOverride) {
  const actions = useProposalActions(chatId);
  const working = useProposals((s) => s.working[offer.id]);
  const error = useProposals((s) => s.errors[offer.id]);
  const prompt = useProposals((s) => s.edits[offer.id]) ?? offer.prompt;
  const pickedSize = useProposals((s) => s.sizes[offer.id]);
  const toggledChars = useProposals((s) => s.characters[offer.id]);
  const hasOfferChars = (offer.character_ids?.length ?? 0) > 0 || override?.chosen !== undefined;
  const { data: library } = useCharacters(hasOfferChars);
  const pickedChars = override ? override.chosen : toggledChars;
  const { size, price, characterIds, totalRefs } = withOfferCharacters(offer, pickedSize, pickedChars, library);

  const toggleOffered = (id: string) => {
    const next = toggleId(toggledChars ?? offer.character_ids ?? [], id);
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
    toggleCharacter: override?.toggle ?? toggleOffered,
    generate: () => actions.generate([offer], override?.chosen, override?.onSaved),
    generatePair: (seq: number, afterPrompt: string, autoRunAfter: boolean) =>
      actions.generatePair(seq, offer, afterPrompt, autoRunAfter),
    skip: () => actions.skip(offer, override?.onSaved),
  };
}
