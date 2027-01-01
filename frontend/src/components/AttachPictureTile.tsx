import { memo, useState } from "react";
import type { ChatMediaItem } from "../lib/chatMedia";
import { useIsMediaVeiled } from "../store/spoilers";
import { SpoilerVeil } from "./SpoilerVeil";
import { cx, focusRing } from "./ui";

interface Props {
  item: ChatMediaItem;
  pickNumber: number | undefined;
  full: boolean;
  onToggle: (item: ChatMediaItem) => void;
}

export const AttachPictureTile = memo(function AttachPictureTile({ item, pickNumber, full, onToggle }: Props) {
  const [failed, setFailed] = useState(false);
  const veiled = useIsMediaVeiled(item.id);
  const picked = pickNumber !== undefined;
  const origin = item.chatTitle ? ` from ${item.chatTitle}` : "";

  return (
    <div className="relative aspect-square overflow-hidden rounded-xl border border-border/75 bg-bg">
      <SpoilerVeil mediaId={item.id} kind="image" compact>
        <button
          type="button"
          aria-pressed={picked}
          aria-label={`${item.label}${origin}`}
          title={item.prompt ?? undefined}
          disabled={veiled || (!picked && (failed || full))}
          onClick={() => onToggle(item)}
          className={cx(
            "relative block size-full cursor-pointer transition-opacity focus-visible:outline-offset-[-2px] disabled:cursor-not-allowed",
            focusRing,
            full && !picked && !veiled && "opacity-45",
          )}
        >
          {failed ? (
            <span className="grid size-full place-items-center px-2 text-center text-[11px] leading-tight text-muted">
              Image unavailable
            </span>
          ) : (
            <img src={item.url} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" />
          )}
        </button>
      </SpoilerVeil>
      {item.chatTitle && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 truncate bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2 pb-1.5 pt-5 text-[11px] font-medium leading-tight text-white/95"
        >
          {item.chatTitle}
        </span>
      )}
      {!veiled && !failed && (
        <span
          aria-hidden="true"
          className={cx(
            "pointer-events-none absolute right-1.5 top-1.5 z-20 grid size-6 place-items-center rounded-full border-2 border-white text-xs font-semibold tabular-nums shadow-soft",
            picked ? "bg-accent text-on-accent" : "bg-black/35",
          )}
        >
          {pickNumber}
        </span>
      )}
      {picked && (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 rounded-xl ring-[3px] ring-inset ring-accent" />
      )}
    </div>
  );
});
