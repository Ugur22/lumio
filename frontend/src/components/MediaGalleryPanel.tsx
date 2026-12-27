import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { animated, useTransition } from "@react-spring/web";
import { useMemo, useRef, useState } from "react";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useReducedMotion } from "../hooks/useReducedMotion";
import {
  filterAndSortMedia,
  formatDuration,
  groupMediaByDate,
  type ChatMediaItem,
  type MediaFilter,
  type MediaSort,
} from "../lib/chatMedia";
import type { Origin } from "./ImageLightbox";
import { CloseIcon, GalleryIcon, JumpIcon, PlayIcon, SortIcon } from "./icons";
import { SpoilerVeil } from "./SpoilerVeil";
import { Button, focusRing } from "./ui";

interface Props {
  open: boolean;
  // Prevents Escape/backdrop clicks from closing the drawer while a lightbox sits on top of it.
  suspended?: boolean;
  items: ChatMediaItem[];
  filter: MediaFilter;
  sort: MediaSort;
  onFilterChange: (filter: MediaFilter) => void;
  onSortChange: (sort: MediaSort) => void;
  onSelect: (item: ChatMediaItem, getOrigin: () => Origin | null) => void;
  onJumpToMessage: (item: ChatMediaItem) => void;
  onClose: () => void;
}

export function MediaGalleryPanel({
  open,
  suspended = false,
  items,
  filter,
  sort,
  onFilterChange,
  onSortChange,
  onSelect,
  onJumpToMessage,
  onClose,
}: Props) {
  const phone = useMediaQuery("(max-width: 720px)");
  const calm = useReducedMotion();
  const scrollerRef = useRef<HTMLDivElement>(null);

  const photoCount = useMemo(() => items.filter((i) => i.kind === "image").length, [items]);
  const videoCount = items.length - photoCount;
  const hasBothTypes = photoCount > 0 && videoCount > 0;
  const effectiveFilter: MediaFilter = hasBothTypes ? filter : "all";

  const visible = useMemo(
    () => filterAndSortMedia(items, effectiveFilter, sort),
    [items, effectiveFilter, sort],
  );
  const groups = useMemo(() => groupMediaByDate(visible), [visible]);

  const transition = useTransition(open, {
    from: { o: 0, offset: 100 },
    enter: { o: 1, offset: 0 },
    leave: { o: 0, offset: 100 },
    immediate: calm,
    config: (_item, _index, phase) =>
      phase === "leave" ? { tension: 380, friction: 34 } : { tension: 310, friction: 28 },
  });

  const filters: { id: MediaFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: items.length },
    { id: "image", label: "Photos", count: photoCount },
    { id: "video", label: "Videos", count: videoCount },
  ];

  const handleClose = () => {
    if (!suspended) onClose();
  };

  return transition(
    (style, show) =>
      show && (
        <Dialog static open onClose={handleClose} className="relative z-40">
          <DialogBackdrop
            as={animated.div}
            style={{ opacity: style.o }}
            className="fixed inset-0 bg-black/35 backdrop-blur-[1px]"
          />
          <div
            className={
              phone
                ? "fixed inset-x-0 bottom-0 flex justify-center"
                : "fixed inset-y-0 right-0 flex max-w-full justify-end"
            }
          >
            <DialogPanel
              as={animated.div}
              style={{
                transform: style.offset.to((v) =>
                  phone ? `translateY(${v}%)` : `translateX(${v}%)`,
                ),
              }}
              className={
                phone
                  ? "flex h-[90dvh] w-full max-w-[560px] flex-col rounded-t-3xl border border-b-0 border-border bg-surface text-text shadow-lift"
                  : "flex h-dvh w-[min(92vw,440px)] flex-col border-l border-border bg-surface text-text shadow-lift"
              }
            >
              {phone && (
                <div aria-hidden="true" className="mx-auto mt-2.5 h-[5px] w-9 shrink-0 rounded-full bg-border" />
              )}

              <div className="flex shrink-0 flex-col gap-3 border-b border-border/80 px-4 pb-3 pt-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-baseline gap-2">
                    <DialogTitle as="h2" className="font-display text-lg font-semibold">
                      Media
                    </DialogTitle>
                    <span className="text-xs font-medium tabular-nums text-muted">
                      {visible.length} {visible.length === 1 ? "item" : "items"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {items.length > 1 && (
                      <Button
                        variant="bare"
                        type="button"
                        aria-label={`Sort order: ${sort === "newest" ? "newest first" : "oldest first"}. Switch sort order`}
                        title={sort === "newest" ? "Showing newest first" : "Showing oldest first"}
                        onClick={() => onSortChange(sort === "newest" ? "oldest" : "newest")}
                        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-bubble hover:text-text"
                      >
                        <SortIcon width={14} height={14} />
                        {sort === "newest" ? "Newest" : "Oldest"}
                      </Button>
                    )}
                    <Button
                      variant="bare"
                      type="button"
                      aria-label="Close media gallery"
                      onClick={onClose}
                      className="-mr-1 grid size-8 place-items-center rounded-full text-muted hover:bg-bubble hover:text-text"
                    >
                      <CloseIcon width={18} height={18} />
                    </Button>
                  </div>
                </div>

                {hasBothTypes && (
                  <div
                    role="group"
                    aria-label="Filter media"
                    className="grid grid-cols-3 rounded-xl border border-border bg-bg p-0.5"
                  >
                    {filters.map((f) => {
                      const active = effectiveFilter === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onFilterChange(f.id)}
                          className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors ${focusRing} ${
                            active
                              ? "bg-surface text-accent shadow-soft"
                              : "text-muted hover:text-text"
                          }`}
                        >
                          {f.label}{" "}
                          <span className="tabular-nums opacity-75">{f.count}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div
                ref={scrollerRef}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-2"
              >
                {visible.length === 0 ? (
                  <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 text-center text-muted">
                    <GalleryIcon width={28} height={28} />
                    <p className="text-sm">No media in this chat yet.</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {groups.map((group) => (
                      <section key={group.key} aria-label={group.label}>
                        <div className="sticky top-0 z-[1] -mx-1 flex items-center justify-between bg-surface/95 px-1 py-1.5 backdrop-blur-sm">
                          <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                            {group.label}
                          </h3>
                          <span className="text-[11px] tabular-nums text-muted/80">
                            {group.items.length}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {group.items.map((item) => (
                            <MediaTile
                              key={item.key}
                              item={item}
                              scrollerRef={scrollerRef}
                              onSelect={onSelect}
                              onJumpToMessage={onJumpToMessage}
                            />
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                )}
              </div>
            </DialogPanel>
          </div>
        </Dialog>
      ),
  );
}

function MediaTile({
  item,
  scrollerRef,
  onSelect,
  onJumpToMessage,
}: {
  item: ChatMediaItem;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  onSelect: (item: ChatMediaItem, getOrigin: () => Origin | null) => void;
  onJumpToMessage: (item: ChatMediaItem) => void;
}) {
  const [failed, setFailed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const durationLabel = formatDuration(item.duration);

  const getOrigin = (): Origin | null => {
    const el = buttonRef.current;
    if (!el) return null;
    return {
      thumb: el.getBoundingClientRect(),
      bounds: scrollerRef.current?.getBoundingClientRect() ?? null,
    };
  };

  return (
    <div className="group relative aspect-square overflow-hidden rounded-lg border border-border/70 bg-bg">
      <SpoilerVeil mediaId={item.id} kind={item.kind} compact>
        <button
          ref={buttonRef}
          type="button"
          aria-label={`Open ${item.label}`}
          title={item.prompt ?? item.label}
          onClick={() => onSelect(item, getOrigin)}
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
                className="size-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.03]"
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
                  className="pointer-events-none absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums text-white"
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
              className="size-full object-cover transition-transform duration-200 ease-out group-hover:scale-[1.04]"
            />
          )}
        </button>
      </SpoilerVeil>

      <button
        type="button"
        aria-label={`Go to message for ${item.label}`}
        title="Go to message"
        onClick={(e) => {
          e.stopPropagation();
          onJumpToMessage(item);
        }}
        className={`absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-black/60 text-white opacity-0 shadow-soft backdrop-blur-xs transition-opacity duration-150 hover:bg-black/80 group-focus-within:opacity-100 group-hover:opacity-100 max-[720px]:hidden ${focusRing}`}
      >
        <JumpIcon width={13} height={13} />
      </button>
    </div>
  );
}
