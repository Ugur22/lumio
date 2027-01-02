import { useDeletedPictures } from "../../hooks/useDeletedPictures";
import { useProposal } from "../../hooks/useProposal";
import { useQuestionCharacters } from "../../hooks/useQuestionCharacters";
import { editSourcesOf, imageModelName, priceLabel } from "../../lib/illustrations";
import { takesReferences } from "../../lib/providers";
import { seedreamReceipt } from "../../lib/receipts";
import type { ProposedImage } from "../../types";
import { CharacterToggles } from "../CharacterToggles";
import { PriceReceipt } from "../PriceReceipt";
import { PromptField } from "../PromptField";
import { RatioPicker } from "../RatioPicker";
import { SourcePicture } from "../SourcePicture";
import { Button } from "../ui";
import { Heading } from "./Heading";

export function Description({ chatId, cardId, offer, focus, onAct }: { chatId: string; cardId: string; offer: ProposedImage; focus: boolean; onAct: () => void }) {
  const characters = useQuestionCharacters(chatId, cardId, offer);
  const { busy, working, error, prompt, size, price, characterIds, totalRefs, generate, skip } = useProposal(chatId, offer, characters.chosen, characters.onSaved);
  const sources = editSourcesOf(offer);
  const sourceDeleted = useDeletedPictures(chatId, sources).length > 0;
  const receipt = seedreamReceipt(offer, size, price, totalRefs);
  const edit = sources.length > 0;
  return (
    <>
      <Heading focus={focus} detail={`Edit anything you like. ${edit ? "Nothing has been changed yet." : "No picture has been made yet."}`}>
        {edit ? "Here is your change in words" : "Here is your picture in words"}
      </Heading>
      {sources.length > 0 && <SourcePicture chatId={chatId} ids={sources} />}
      {sourceDeleted && <p role="status" className="text-warn-bar">A picture this needs was deleted, so it can't be made. Choose Not now to put this away.</p>}
      <CharacterToggles
        items={characters.items.map((c) => ({ id: c.id, name: c.name, character: c }))}
        activeIds={characterIds}
        references={takesReferences(offer.image_provider)}
        disabled={busy}
        onToggle={characters.toggle}
      />
      {characters.failed && (
        <p role="alert" className="text-warn-bar">
          Your characters could not be loaded. <Button variant="link" onClick={characters.retry}>Try again</Button>
        </p>
      )}
      <PromptField offer={offer} prompt={prompt} disabled={busy} className="font-serif text-[15px] leading-relaxed" />
      <RatioPicker offer={offer} size={size} disabled={busy} />
      {offer.note && <p className="text-muted">{offer.note}</p>}
      <p className="text-xs text-muted">{imageModelName(offer.model)} · {size}</p>
      {receipt && <PriceReceipt {...receipt} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" className="min-h-[44px]" disabled={busy || sourceDeleted || !characters.ready || !prompt.trim()} onClick={() => { onAct(); void generate(); }}>
          {edit ? "Make the change" : "Make the picture"} · {priceLabel(price)}
        </Button>
        <Button variant="secondary" className="min-h-[44px]" disabled={busy} loading={working === "skipping"} onClick={() => { onAct(); void skip(); }}>Not now</Button>
      </div>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
    </>
  );
}
