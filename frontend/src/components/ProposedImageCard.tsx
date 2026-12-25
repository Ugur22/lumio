import { imageUrl } from "../api";
import { useProposalActions } from "../hooks/useProposalActions";
import { imageModelName, priceLabel, totalPrice } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";
import { IllustratingBox } from "./IllustratingBox";
import { ImageIcon } from "./icons";
import { Button, TextArea } from "./ui";

export function ProposedImageCard({ chatId, offer }: { chatId: string; offer: ProposedImage }) {
  const { busy, generate, skip } = useProposalActions(chatId);
  const working = useProposals((s) => s.working[offer.id]);
  const error = useProposals((s) => s.errors[offer.id]);
  const prompt = useProposals((s) => s.edits[offer.id]) ?? offer.prompt;
  if (working === "generating") return <IllustratingBox />;
  return (
    <figure className="my-4 max-w-[62ch] space-y-3 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <ImageIcon width={18} height={18} aria-hidden="true" /> {offer.edit_of ? "Picture change ready to generate" : "Illustration ready to generate"}
      </figcaption>
      {offer.note && <p className="text-muted">{offer.note}</p>}
      {offer.edit_of && (
        <img src={imageUrl(chatId, offer.edit_of)} alt="The picture that will be changed" className="max-h-28 rounded-lg border border-border" />
      )}
      <TextArea aria-label={offer.edit_of ? "What to change" : "Picture description"} className="w-full" rows={3} maxLength={1500} value={prompt} disabled={busy}
        onChange={(e) => useProposals.setState((s) => ({ edits: { ...s.edits, [offer.id]: e.target.value } }))} />
      <p className="text-xs text-muted">{imageModelName(offer.model)} · {offer.size}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy || !prompt.trim()} onClick={() => void generate([offer])}>Generate · {priceLabel(offer.price)}</Button>
        <Button disabled={busy} loading={working === "skipping"} onClick={() => void skip(offer)}>Skip</Button>
      </div>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
    </figure>
  );
}

export function GenerateAll({ chatId, offers }: { chatId: string; offers: ProposedImage[] }) {
  const { busy, generate } = useProposalActions(chatId);
  const blank = useProposals((s) => offers.some((o) => s.edits[o.id]?.trim() === ""));
  return (
    <Button variant="secondary" className="my-2" disabled={busy || blank} onClick={() => void generate(offers)}>
      Generate all {offers.length} · {priceLabel(totalPrice(offers))}
    </Button>
  );
}
