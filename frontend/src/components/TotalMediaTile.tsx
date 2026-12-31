import { useState } from "react";
import { formatDuration, type ChatMediaItem } from "../lib/chatMedia";
import { ArchiveIcon, JumpIcon, PlayIcon } from "./icons";
import { SpoilerVeil } from "./SpoilerVeil";
import { focusRing } from "./ui";

interface Props {
  item: ChatMediaItem;
  onSelect: () => void;
  onJump: () => void;
}

export function TotalMediaTile({ item, onSelect, onJump }: Props) {
  const [failed, setFailed] = useState(false);
  const durationLabel = formatDuration(item.duration);
  const chatName = item.chatTitle || "Chat";

  return (
    <div className="group relative aspect-square overflow-hidden rounded-xl border border-border/75 bg-bg">
      <SpoilerVeil mediaId={item.id} kind={item.kind} compact>
        <button
          type="button"
          aria-label={`Open ${item.label} from ${chatName}`}
          title={item.prompt ? `${item.prompt} — ${chatName}` : chatName}
          onClick={onSelect}
          className={`relative block size-full cursor-pointer text-left ${focusRing} focus-visible:outline-offset-[-2px]`}
        >
          {failed ? (
            <span className="grid size-full place-items-center px-2 text-center text-[11px] leading-tight text-muted">
              {item.kind === "video" ? "Video unavailable" : "Image unavailable"}
            </span>
          ) : item.kind === "video" ? (
            <>
              <video
                src={item.url}
                preload="metadata"
                muted
                playsInline
                onError={() => setFailed(true)}
                className="size-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03] motion-reduce:transition-none"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 grid place-items-center bg-black/15 transition-colors group-hover:bg-black/25"
              >
                <span className="grid size-9 place-items-center rounded-full bg-black/60 text-white shadow-soft backdrop-blur-xs">
                  <PlayIcon width={14} height={14} className="translate-x-[1px]" />
                </span>
              </span>
              {durationLabel && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-7 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-white"
                >
                  {durationLabel}
                </span>
              )}
            </>
          ) : (
            <img
              src={item.url}
              alt={item.label}
              loading="lazy"
              onError={() => setFailed(true)}
              className="size-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
            />
          )}
        </button>
      </SpoilerVeil>

      {/* Subtle chat origin label at bottom (stays visible even when veiled) */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex items-center gap-1 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2 pb-1.5 pt-5 text-[11px] font-medium leading-tight text-white/95"
      >
        {item.archived && <ArchiveIcon width={11} height={11} className="flex-none opacity-85" />}
        <span className="truncate">{chatName}</span>
      </span>

      <button
        type="button"
        aria-label={`Open chat ${chatName}`}
        title={`Open "${chatName}" at this ${item.kind}`}
        onClick={(e) => {
          e.stopPropagation();
          onJump();
        }}
        className={`absolute right-1.5 top-1.5 z-20 grid size-7 place-items-center rounded-full bg-black/65 text-white opacity-0 shadow-soft backdrop-blur-xs transition-opacity duration-150 hover:bg-black/85 group-focus-within:opacity-100 group-hover:opacity-100 max-[720px]:hidden ${focusRing}`}
      >
        <JumpIcon width={13} height={13} />
      </button>
    </div>
  );
}
