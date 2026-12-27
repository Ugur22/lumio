import { useEffect, useRef } from "react";
import type { ChatMediaItem } from "../lib/chatMedia";
import { useSpoilers } from "../store/spoilers";
import { PlayIcon } from "./icons";

interface Props {
  items: ChatMediaItem[];
  activeIndex: number;
  calm: boolean;
  onSelect: (index: number) => void;
}

export function MediaFilmstrip({ items, activeIndex, calm, onSelect }: Props) {
  const stripRef = useRef<HTMLDivElement>(null);
  const spoilerEnabled = useSpoilers((s) => s.enabled);
  const veiled = useSpoilers((s) => s.veiled);

  useEffect(() => {
    const active = stripRef.current?.querySelector<HTMLElement>("[data-active='true']");
    active?.scrollIntoView?.({ inline: "center", block: "nearest", behavior: calm ? "auto" : "smooth" });
  }, [activeIndex, calm]);

  if (items.length <= 1) return null;

  return (
    <div
      ref={stripRef}
      role="tablist"
      aria-label="Chat media thumbnails"
      className="flex max-w-full items-center gap-1.5 overflow-x-auto px-2 py-1"
    >
      {items.map((entry, i) => {
        const active = i === activeIndex;
        const hidden = spoilerEnabled && Boolean(veiled[entry.id]);
        const blurClass = hidden ? "scale-110 blur-[6px] brightness-90" : "";
        return (
          <button
            key={entry.key}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={`View item ${i + 1} of ${items.length}`}
            data-active={active ? "true" : undefined}
            onClick={() => onSelect(i)}
            className={`relative size-12 shrink-0 overflow-hidden rounded-lg border transition-all duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
              active
                ? "scale-105 border-accent opacity-100 ring-2 ring-accent"
                : "border-white/15 opacity-55 hover:opacity-90"
            }`}
          >
            {entry.kind === "video" ? (
              <>
                <video
                  src={entry.url}
                  preload="metadata"
                  muted
                  playsInline
                  className={`size-full object-cover ${blurClass}`}
                />
                <span aria-hidden="true" className="absolute inset-0 grid place-items-center bg-black/30">
                  <PlayIcon width={12} height={12} className="text-white" />
                </span>
              </>
            ) : (
              <img src={entry.url} alt="" loading="lazy" className={`size-full object-cover ${blurClass}`} />
            )}
          </button>
        );
      })}
    </div>
  );
}
