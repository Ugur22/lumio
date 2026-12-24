import { useProposalActions } from "../hooks/useProposalActions";
import { imageModelName, priceLabel, totalPrice } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";
import { IllustratingBox } from "./IllustratingBox";
import { ImageIcon } from "./icons";
import { Button } from "./ui";

export function ProposedImageCard({ chatId, offer }: { chatId: string; offer: ProposedImage }) {
  const { busy, generate, skip } = useProposalActions(chatId);
  const working = useProposals((s) => s.working[offer.id]);
  const error = useProposals((s) => s.errors[offer.id]);
  if (working === "generating") return <IllustratingBox />;
  return (
    <figure className="my-4 max-w-[62ch] space-y-3 rounded-xl border border-border bg-bubble p-4 text-sm [overflow-wrap:anywhere]">
      <figcaption className="flex items-center gap-2 font-medium">
        <ImageIcon width={18} height={18} aria-hidden="true" /> Illustration ready to generate
      </figcaption>
      <p className="italic">{offer.prompt}</p>
      <p className="text-xs text-muted">{imageModelName(offer.model)} · {offer.size}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy} onClick={() => void generate([offer])}>Generate · {priceLabel(offer.price)}</Button>
        <Button disabled={busy} loading={working === "skipping"} onClick={() => void skip(offer)}>Skip</Button>
      </div>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
    </figure>
  );
}

export function GenerateAll({ chatId, offers }: { chatId: string; offers: ProposedImage[] }) {
  const { busy, generate } = useProposalActions(chatId);
  return (
    <Button variant="secondary" className="my-2" disabled={busy} onClick={() => void generate(offers)}>
      Generate all {offers.length} · {priceLabel(totalPrice(offers))}
    </Button>
  );
}
