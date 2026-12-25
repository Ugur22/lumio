import { Radio, RadioGroup } from "@headlessui/react";
import { useProposals } from "../store/proposals";
import type { ProposedImage } from "../types";

interface Shape {
  name: string;
  ratio: string;
  use: string;
}

const SQUARE: Shape = { name: "Square", ratio: "1:1", use: "Good for a profile picture or a post" };
const SHAPES: Record<string, Shape> = {
  "1792x1024": { name: "Wide", ratio: "16:9", use: "Fills a computer or TV screen" },
  "1536x1024": { name: "Photo", ratio: "3:2", use: "Like a photo from a camera" },
  "1024x1024": SQUARE,
  "512x512": SQUARE,
  "256x256": SQUARE,
  "1024x1536": { name: "Portrait", ratio: "2:3", use: "Like a poster or a book cover" },
  "1024x1792": { name: "Phone", ratio: "9:16", use: "Fills a phone screen held upright" },
  auto: { name: "Auto", ratio: "Any", use: "The image model chooses the shape" },
};
const shapeOf = (size: string): Shape => SHAPES[size] ?? { name: size, ratio: "", use: "" };

const AREA = 1100;

// The same small landscape cropped to each shape, all with the same area, so only the shape differs.
function Preview({ size }: { size: string }) {
  const [width = 1, height = 1] = size.split("x").map(Number);
  const ratio = size === "auto" ? 1 : width / height;
  return (
    <span aria-hidden="true" className="grid h-12 place-items-center">
      <span style={{ width: Math.sqrt(AREA * ratio), height: Math.sqrt(AREA / ratio) }}
        className={`relative overflow-hidden rounded-[5px] border-2 border-current ${size === "auto" ? "border-dashed" : ""}`}>
        <svg viewBox="0 0 60 60" preserveAspectRatio="xMidYMid slice" className="block size-full" fill="currentColor">
          <rect width="60" height="60" opacity="0.12" />
          <circle cx="37" cy="25" r="5" opacity="0.55" />
          <path d="M0 42 L20 27 L34 40 L43 33 L60 43 V60 H0 Z" opacity="0.45" />
          <path d="M0 47 Q30 38 60 48 V60 H0 Z" opacity="0.6" />
        </svg>
        {shapeOf(size).name === "Phone" && <span className="absolute left-1/2 top-[3px] h-[2px] w-2 -translate-x-1/2 rounded-full bg-current" />}
      </span>
    </span>
  );
}

export function RatioPicker({ offer, size, disabled }: { offer: ProposedImage; size: string; disabled: boolean }) {
  if (offer.sizes.length < 2) return null;
  return (
    <div className="space-y-1.5">
      <p aria-hidden="true" className="text-[13px] font-medium">Shape</p>
      <RadioGroup aria-label="Shape" value={size} disabled={disabled} className="flex flex-wrap gap-1.5"
        onChange={(picked) => useProposals.setState((s) => ({ sizes: { ...s.sizes, [offer.id]: picked } }))}>
        {offer.sizes.map((s) => {
          const { name, ratio } = shapeOf(s.size);
          return (
            <Radio key={s.size} value={s.size} aria-label={`${name} ${ratio}`.trim()}
              className="group flex min-w-[60px] max-w-24 flex-1 cursor-pointer flex-col items-center rounded-xl border border-border bg-surface px-1 pb-2 pt-1.5 text-center text-[13px] leading-tight outline-none hover:border-accent data-[checked]:border-accent data-[checked]:bg-[color-mix(in_srgb,var(--accent)_15%,var(--surface))] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60 data-[focus]:outline data-[focus]:outline-2 data-[focus]:outline-offset-2 data-[focus]:outline-accent">
              <span className="text-muted group-data-[checked]:text-accent"><Preview size={s.size} /></span>
              <span className="mt-1 font-medium group-data-[checked]:font-semibold">{name}</span>
              <span className="text-xs text-muted">{ratio}</span>
            </Radio>
          );
        })}
      </RadioGroup>
      <p className="text-[13px] text-muted">{shapeOf(size).use}</p>
    </div>
  );
}
