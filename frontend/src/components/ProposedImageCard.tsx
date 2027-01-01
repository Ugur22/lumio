import { useState } from "react";
import { characterImageUrl, imageUrl } from "../api";
import { useCharacters } from "../hooks/useCharacters";
import { useDeletedPictures } from "../hooks/useDeletedPictures";
import { useProposal } from "../hooks/useProposal";
import { useProposalActions } from "../hooks/useProposalActions";
import { aspectOf, editSourcesOf, imageModelName, priceLabel, referenceFee, totalPrice, withOfferCharacters } from "../lib/illustrations";
import { takesReferences } from "../lib/providers";
import { seedreamReceipt } from "../lib/receipts";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";
import { IllustratingBox } from "./IllustratingBox";
import { ImageIcon, UserIcon } from "./icons";
import { PriceReceipt } from "./PriceReceipt";
import { PromptField } from "./PromptField";
import { RatioPicker } from "./RatioPicker";
import { SourcePicture } from "./SourcePicture";
import { Button, CheckboxField, fieldClass, focusRing } from "./ui";

export function ProposedImageCard({ chatId, seq, offer }: { chatId: string; seq?: number; offer: ProposedImage }) {
  const { busy, working, error, prompt, size, price, characterIds, totalRefs, toggleCharacter, generate, generatePair, skip } = useProposal(chatId, offer);
  const sources = editSourcesOf(offer);
  const sourceDeleted = useDeletedPictures(chatId, sources).length > 0;
  const offerCharIds = offer.character_ids ?? [];
  const offerCharNames = offer.character_names ?? [];
  const { data: library } = useCharacters(offerCharIds.length > 0);
  const canChainAfter = seq !== undefined && takesReferences(offer.image_provider) && sources.length === 0;
  const [chainAfter, setChainAfter] = useState(false);
  const [afterPrompt, setAfterPrompt] = useState("");
  const [autoRunAfter, setAutoRunAfter] = useState(true);

  if (working === "generating") {
    return (
      <IllustratingBox
        ratio={aspectOf(size)}
        sourceUrl={sources[0] ? imageUrl(chatId, sources[0]) : undefined}
        meta={size !== "auto" ? `${imageModelName(offer.model)} · ${size.replace("x", "×")}` : imageModelName(offer.model)}
      />
    );
  }
  const heading = sources.length > 1
    ? `Picture from ${sources.length} references ready to generate`
    : sources.length === 1
      ? "Picture change ready to generate"
      : chainAfter
        ? "Before & After ready to generate"
        : "Illustration ready to generate";

  const receipt = seedreamReceipt(offer, size, price, totalRefs);
  const pairPrice = price === null ? null : Math.round((price * 2 + referenceFee(offer)) * 10000) / 10000;
  const pill = `cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;

  return (
    <figure className="my-4 max-w-[62ch] space-y-3 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <ImageIcon width={18} height={18} aria-hidden="true" /> {heading}
      </figcaption>
      {offer.note && <p className="text-muted">{offer.note}</p>}
      {sources.length > 0 && <SourcePicture chatId={chatId} ids={sources} />}
      {sourceDeleted && <p role="status" className="text-warn-bar">A picture this needs was deleted, so it can't be made. Choose Skip to remove this card.</p>}
      {offerCharIds.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted">Character references (click to toggle for this picture)</p>
          <div className="flex flex-wrap gap-1.5">
            {offerCharIds.map((cid, idx) => {
              const char = library?.find((c) => c.id === cid);
              const name = char?.name ?? offerCharNames[idx] ?? "Character";
              const active = characterIds.includes(cid);
              return (
                <button
                  key={cid}
                  type="button"
                  aria-pressed={active}
                  disabled={busy}
                  onClick={() => toggleCharacter(cid)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "border-accent/50 bg-accent/10 text-accent"
                      : "border-border bg-surface text-muted line-through opacity-70"
                  } ${focusRing}`}
                >
                  {char?.images[0] ? (
                    <img src={characterImageUrl(char.id, char.images[0].id)} alt="" className="size-4 rounded-full object-cover" />
                  ) : (
                    <UserIcon width={12} height={12} />
                  )}
                  <span>{name}</span>
                  {char && takesReferences(offer.image_provider) && (
                    <span className="text-[11px] opacity-75">({char.images.length})</span>
                  )}
                </button>
              );
            })}
          </div>
          {takesReferences(offer.image_provider) && characterIds.length > 0 && (
            <p className="text-[11px] text-muted">
              Reference photos and an automatic likeness lock are prepended when generating—just describe the framing, pose, lighting, and setting.
            </p>
          )}
        </div>
      )}
      <PromptField offer={offer} prompt={prompt} disabled={busy} />
      {canChainAfter && (
        <div className="space-y-2 rounded-xl border border-border bg-surface/60 p-3">
          <CheckboxField
            label="Chain an After shot (Before → After)"
            description="Generates Before at full resolution, then edits it with Seedream to keep pose, framing, and background locked."
            checked={chainAfter}
            disabled={busy}
            onChange={setChainAfter}
          />
          {chainAfter && (
            <div className="space-y-2 pt-1">
              <textarea
                aria-label="What changes in the After shot"
                rows={2}
                disabled={busy}
                value={afterPrompt}
                maxLength={offer.max_chars}
                onChange={(e) => setAfterPrompt(e.target.value)}
                placeholder="Describe only what changes in the After shot (e.g. turn the warm lamp on, night outside)"
                className={`${fieldClass} w-full resize-y text-[14px] leading-relaxed`}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="group" aria-label="After timing" className="inline-flex rounded-lg border border-border bg-bg p-0.5">
                  <button type="button" disabled={busy} aria-pressed={autoRunAfter} onClick={() => setAutoRunAfter(true)} className={pill}>
                    Generate both
                  </button>
                  <button type="button" disabled={busy} aria-pressed={!autoRunAfter} onClick={() => setAutoRunAfter(false)} className={pill}>
                    Check Before first
                  </button>
                </div>
                <span className="text-xs text-muted">
                  {autoRunAfter ? "Shown side-by-side once both finish" : "Review Before, then click to run After"}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
      <RatioPicker offer={offer} size={size} disabled={busy} />
      <p className="text-xs text-muted">{imageModelName(offer.model)} · {size}</p>
      {receipt && <PriceReceipt {...receipt} />}
      <div className="flex flex-wrap items-center gap-3">
        {chainAfter && seq !== undefined ? (
          <Button
            variant="primary"
            disabled={busy || !prompt.trim() || !afterPrompt.trim()}
            onClick={() => void generatePair(seq, afterPrompt, autoRunAfter)}
          >
            {autoRunAfter ? `Generate pair · ${priceLabel(pairPrice)}` : `Generate Before · ${priceLabel(price)}`}
          </Button>
        ) : (
          <Button variant="primary" disabled={busy || sourceDeleted || !prompt.trim()} onClick={() => void generate()}>Generate · {priceLabel(price)}</Button>
        )}
        <Button disabled={busy} loading={working === "skipping"} onClick={() => void skip()}>Skip</Button>
      </div>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
    </figure>
  );
}

export function GenerateAll({ chatId, offers: waiting }: { chatId: string; offers: ProposedImage[] }) {
  const { busy, generate } = useProposalActions(chatId);
  const deleted = useDeletedPictures(chatId, waiting.flatMap(editSourcesOf));
  const offers = waiting.filter((o) => !editSourcesOf(o).some((id) => deleted.includes(id)));
  const sizes = useProposals((s) => s.sizes);
  const characters = useProposals((s) => s.characters);
  const { data: library } = useCharacters(offers.some((o) => (o.character_ids?.length ?? 0) > 0));
  const blank = useProposals((s) => offers.some((o) => s.edits[o.id]?.trim() === ""));
  const adjusted = offers.map((o) => {
    const res = withOfferCharacters(o, sizes[o.id], characters[o.id], library);
    return { ...o, size: res.size, price: res.price };
  });
  if (offers.length < 2) return null;
  return (
    <Button variant="secondary" className="my-2" disabled={busy || blank} onClick={() => void generate(offers)}>
      Generate all {offers.length} · {priceLabel(totalPrice(adjusted))}
    </Button>
  );
}
