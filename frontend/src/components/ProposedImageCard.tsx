import { useProposal } from "../hooks/useProposal";
import { useProposalActions } from "../hooks/useProposalActions";
import { aspectOf, editSourcesOf, imageModelName, priceLabel, totalPrice, withSize } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";
import { IllustratingBox } from "./IllustratingBox";
import { ImageIcon } from "./icons";
import { PromptField } from "./PromptField";
import { RatioPicker } from "./RatioPicker";
import { SourcePicture } from "./SourcePicture";
import { Button } from "./ui";

export function ProposedImageCard({ chatId, offer }: { chatId: string; offer: ProposedImage }) {
  const { busy, working, error, prompt, size, price, generate, skip } = useProposal(chatId, offer);
  const sources = editSourcesOf(offer);
  if (working === "generating") return <IllustratingBox ratio={aspectOf(size)} />;
  const heading = sources.length > 1
    ? `Picture from ${sources.length} references ready to generate`
    : sources.length === 1
      ? "Picture change ready to generate"
      : "Illustration ready to generate";
  return (
    <figure className="my-4 max-w-[62ch] space-y-3 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <ImageIcon width={18} height={18} aria-hidden="true" /> {heading}
      </figcaption>
      {offer.note && <p className="text-muted">{offer.note}</p>}
      {sources.length > 0 && <SourcePicture chatId={chatId} ids={sources} />}
      <PromptField offer={offer} prompt={prompt} disabled={busy} />
      <RatioPicker offer={offer} size={size} disabled={busy} />
      <p className="text-xs text-muted">{imageModelName(offer.model)} · {size}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy || !prompt.trim()} onClick={() => void generate()}>Generate · {priceLabel(price)}</Button>
        <Button disabled={busy} loading={working === "skipping"} onClick={() => void skip()}>Skip</Button>
      </div>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
    </figure>
  );
}

export function GenerateAll({ chatId, offers }: { chatId: string; offers: ProposedImage[] }) {
  const { busy, generate } = useProposalActions(chatId);
  const sizes = useProposals((s) => s.sizes);
  const blank = useProposals((s) => offers.some((o) => s.edits[o.id]?.trim() === ""));
  return (
    <Button variant="secondary" className="my-2" disabled={busy || blank} onClick={() => void generate(offers)}>
      Generate all {offers.length} · {priceLabel(totalPrice(offers.map((o) => withSize(o, sizes[o.id]))))}
    </Button>
  );
}
