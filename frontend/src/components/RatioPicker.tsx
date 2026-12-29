import { Radio, RadioGroup } from "@headlessui/react";
import { formatUsd } from "../lib/illustrations";
import { useProposals } from "../store/proposals";
import type { ProposedImage, VideoRatio } from "../types";

interface Shape {
  name: string;
  ratio: string;
  use: string;
  hd?: boolean;
}

const STRIP: Shape = { name: "Strip", ratio: "3:1", use: "Extra wide, fits 4–5 frames in a row" };
const CINEMA: Shape = { name: "Cinema", ratio: "21:9", use: "Very wide, good for 3 frames or panoramas" };
const WIDE: Shape = { name: "Wide", ratio: "16:9", use: "Fills a computer or TV screen" };
const PHOTO: Shape = { name: "Photo", ratio: "3:2", use: "Like a photo from a camera, or a 2-row grid" };
const SQUARE: Shape = { name: "Square", ratio: "1:1", use: "Good for a profile picture or a post" };
const PORTRAIT: Shape = { name: "Portrait", ratio: "2:3", use: "Like a poster or a book cover" };
const PHONE: Shape = { name: "Phone", ratio: "9:16", use: "Fills a phone screen held upright" };

const SHAPES: Record<string, Shape> = {
  // ModelArk 1.5K Standard ($0.02)
  "2688x896": STRIP,
  "2352x1008": CINEMA,
  "2048x1152": WIDE,
  "1872x1248": PHOTO,
  "1536x1536": SQUARE,
  "1248x1872": PORTRAIT,
  "1152x2048": PHONE,
  // ModelArk 2K HD ($0.035)
  "3456x1152": { ...STRIP, hd: true },
  "3136x1344": { ...CINEMA, hd: true },
  "2816x1584": { ...WIDE, hd: true },
  "2496x1664": { ...PHOTO, hd: true },
  "2048x2048": { ...SQUARE, hd: true },
  "1664x2496": { ...PORTRAIT, hd: true },
  "1584x2816": { ...PHONE, hd: true },
  // Venice / legacy sizes
  "1792x1024": WIDE,
  "1536x1024": PHOTO,
  "1024x1024": SQUARE,
  "512x512": SQUARE,
  "256x256": SQUARE,
  "1024x1536": PORTRAIT,
  "1024x1792": PHONE,
  auto: { name: "Auto", ratio: "Any", use: "The image model chooses the shape" },
};
const shapeOf = (size: string): Shape => SHAPES[size] ?? { name: size, ratio: "", use: "" };

const AREA = 1000;

const TILE_CLASS =
  "group flex min-w-[64px] max-w-24 flex-1 cursor-pointer flex-col items-center rounded-xl border border-border bg-surface px-1 pb-2 pt-1.5 text-center text-[13px] leading-tight outline-none hover:border-accent data-[checked]:border-accent data-[checked]:bg-[color-mix(in_srgb,var(--accent)_15%,var(--surface))] data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60 data-[focus]:outline data-[focus]:outline-2 data-[focus]:outline-offset-2 data-[focus]:outline-accent";

function parseAspect(spec: string): number {
  if (spec === "auto") return 1;
  const [width = 1, height = 1] = spec.split(/[x:]/).map(Number);
  return width > 0 && height > 0 ? width / height : 1;
}

// The same small landscape cropped to each shape, all with the same area, so only the shape differs.
function Preview({ spec, isPhone, dashed = false }: { spec: string; isPhone: boolean; dashed?: boolean }) {
  const ratio = parseAspect(spec);
  return (
    <span aria-hidden="true" className="grid h-12 place-items-center">
      <span style={{ width: Math.sqrt(AREA * ratio), height: Math.sqrt(AREA / ratio) }}
        className={`relative overflow-hidden rounded-[5px] border-2 border-current ${dashed ? "border-dashed" : ""}`}>
        <svg viewBox="0 0 60 60" preserveAspectRatio="xMidYMid slice" className="block size-full" fill="currentColor">
          <rect width="60" height="60" opacity="0.12" />
          <circle cx="37" cy="25" r="5" opacity="0.55" />
          <path d="M0 42 L20 27 L34 40 L43 33 L60 43 V60 H0 Z" opacity="0.45" />
          <path d="M0 47 Q30 38 60 48 V60 H0 Z" opacity="0.6" />
        </svg>
        {isPhone && <span className="absolute left-1/2 top-[3px] h-[2px] w-2 -translate-x-1/2 rounded-full bg-current" />}
      </span>
    </span>
  );
}

export function RatioPicker({ offer, size, disabled }: { offer: ProposedImage; size: string; disabled: boolean }) {
  if (offer.sizes.length < 2) return null;
  const standard = offer.sizes.filter((s) => !shapeOf(s.size).hd);
  const hd = offer.sizes.filter((s) => shapeOf(s.size).hd);
  const hasDetailToggle = standard.length > 0 && hd.length > 0;
  const current = shapeOf(size);
  const isHd = hasDetailToggle && Boolean(current.hd);
  const visible = hasDetailToggle ? (isHd ? hd : standard) : offer.sizes;

  const pick = (nextSize: string) =>
    useProposals.setState((s) => ({ sizes: { ...s.sizes, [offer.id]: nextSize } }));

  const switchDetail = (wantHd: boolean) => {
    if (wantHd === isHd) return;
    const pool = wantHd ? hd : standard;
    const matched = pool.find((s) => shapeOf(s.size).ratio === current.ratio) ?? pool[0];
    if (matched) pick(matched.size);
  };

  const stdPrice = standard[0]?.price ?? null;
  const hdPrice = hd[0]?.price ?? null;

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p aria-hidden="true" className="text-[13px] font-medium">Shape</p>
        {hasDetailToggle && (
          <div role="group" aria-label="Detail" className="inline-flex rounded-lg border border-border bg-bg p-0.5 text-xs">
            <button
              type="button"
              disabled={disabled}
              aria-pressed={!isHd}
              onClick={() => switchDetail(false)}
              className="cursor-pointer rounded-md px-2.5 py-1 font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft disabled:cursor-not-allowed disabled:opacity-60"
            >
              Standard{stdPrice !== null ? ` · ${formatUsd(stdPrice)}` : ""}
            </button>
            <button
              type="button"
              disabled={disabled}
              aria-pressed={isHd}
              onClick={() => switchDetail(true)}
              className="cursor-pointer rounded-md px-2.5 py-1 font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft disabled:cursor-not-allowed disabled:opacity-60"
            >
              HD 2K{hdPrice !== null ? ` · ${formatUsd(hdPrice)}` : ""}
            </button>
          </div>
        )}
      </div>
      <RadioGroup aria-label="Shape" value={size} disabled={disabled} className="flex flex-wrap gap-1.5" onChange={pick}>
        {visible.map((s) => {
          const { name, ratio } = shapeOf(s.size);
          return (
            <Radio key={s.size} value={s.size} aria-label={`${name} ${ratio}`.trim()} className={TILE_CLASS}>
              <span className="text-muted group-data-[checked]:text-accent">
                <Preview spec={s.size} isPhone={name === "Phone"} dashed={s.size === "auto"} />
              </span>
              <span className="mt-1 font-medium group-data-[checked]:font-semibold">{name}</span>
              <span className="text-xs text-muted">{ratio}</span>
            </Radio>
          );
        })}
      </RadioGroup>
      <p className="text-[13px] text-muted">
        {current.use}
        {isHd ? " · sharper 2K for multi-frame detail" : ""}
      </p>
    </div>
  );
}

const VIDEO_SHAPES: Record<VideoRatio, Shape> = {
  "21:9": { name: "Cinema", ratio: "21:9", use: "Very wide, like a movie theater screen" },
  "16:9": WIDE,
  "4:3": { name: "Classic", ratio: "4:3", use: "Classic TV or tablet screen" },
  "1:1": SQUARE,
  "3:4": { name: "Vertical", ratio: "3:4", use: "Tall frame for portraits and social feeds" },
  "9:16": PHONE,
};

const VIDEO_SHAPE_ORDER: VideoRatio[] = ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];

export function VideoRatioPicker({
  value,
  allowed,
  disabled,
  onChange,
}: {
  value: VideoRatio;
  allowed: VideoRatio[];
  disabled: boolean;
  onChange: (ratio: VideoRatio) => void;
}) {
  const current = VIDEO_SHAPES[value] ?? { name: value, ratio: value, use: "" };
  return (
    <div className="space-y-1.5">
      <p aria-hidden="true" className="text-[13px] font-medium">Aspect ratio</p>
      <RadioGroup aria-label="Aspect ratio" value={value} disabled={disabled} className="flex flex-wrap gap-1.5" onChange={onChange}>
        {VIDEO_SHAPE_ORDER.filter((r) => allowed.includes(r)).map((r) => {
          const { name, ratio } = VIDEO_SHAPES[r];
          return (
            <Radio key={r} value={r} aria-label={`${name} ${ratio}`} className={TILE_CLASS}>
              <span className="text-muted group-data-[checked]:text-accent">
                <Preview spec={r} isPhone={name === "Phone"} />
              </span>
              <span className="mt-1 font-medium group-data-[checked]:font-semibold">{name}</span>
              <span className="text-xs text-muted">{ratio}</span>
            </Radio>
          );
        })}
      </RadioGroup>
      <p className="text-[13px] text-muted">{current.use}</p>
    </div>
  );
}
