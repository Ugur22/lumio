import { Radio, RadioGroup } from "@headlessui/react";
import { aspectOf, ratioName } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";

export function RatioPicker({ offer, size, disabled }: { offer: ProposedImage; size: string; disabled: boolean }) {
  if (offer.sizes.length < 2) return null;
  return (
    <div className="space-y-1.5">
      <p aria-hidden="true" className="text-[13px] font-medium">Aspect ratio</p>
      <RadioGroup aria-label="Aspect ratio" value={size} disabled={disabled} className="flex flex-wrap gap-1.5"
        onChange={(picked) => useProposals.setState((s) => ({ sizes: { ...s.sizes, [offer.id]: picked } }))}>
        {offer.sizes.map((s) => {
          const wide = Number.parseInt(s.size) >= Number(s.size.split("x")[1] ?? 0);
          return (
            <Radio key={s.size} value={s.size} aria-label={ratioName(s.size)}
              className="flex min-h-[52px] min-w-[52px] max-w-20 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-border bg-surface px-1.5 text-[13px] text-muted outline-none hover:border-accent data-[checked]:border-accent data-[checked]:bg-[color-mix(in_srgb,var(--accent)_15%,transparent)] data-[checked]:font-semibold data-[checked]:text-text data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60 data-[focus]:outline data-[focus]:outline-2 data-[focus]:outline-offset-2 data-[focus]:outline-accent">
              <span className="grid size-5 place-items-center">
                <span style={{ aspectRatio: aspectOf(s.size) }} className={`rounded-[2px] border-[1.5px] border-current ${s.size === "auto" ? "border-dashed" : ""} ${wide ? "w-full" : "h-full"}`} />
              </span>
              {ratioName(s.size)}
            </Radio>
          );
        })}
      </RadioGroup>
    </div>
  );
}
