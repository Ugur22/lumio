import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";
import { cx, TextArea } from "./ui";

export function PromptField({ offer, prompt, disabled, className }: { offer: ProposedImage; prompt: string; disabled: boolean; className?: string }) {
  return (
    <TextArea aria-label={offer.edit_of ? "What to change" : "Picture description"} className={cx("w-full", className)} rows={3} maxLength={offer.max_chars} value={prompt} disabled={disabled}
      onChange={(e) => useProposals.setState((s) => ({ edits: { ...s.edits, [offer.id]: e.target.value } }))} />
  );
}
