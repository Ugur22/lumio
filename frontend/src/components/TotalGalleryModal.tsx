import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { animated, useTransition } from "@react-spring/web";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMediaLibrary } from "../hooks/useMediaLibrary";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useReducedMotion } from "../hooks/useReducedMotion";
import {
  groupMediaByDate,
  type ChatMediaItem,
  type MediaFilter,
  type MediaSort,
} from "../lib/chatMedia";
import { openNewShot } from "../store/shots";
import { CloseIcon, GalleryIcon, SortIcon } from "./icons";
import { MediaLightbox } from "./MediaLightbox";
import type { SaveCharacterSource } from "./SaveCharacterModal";
import { TotalMediaTile } from "./TotalMediaTile";
import { Button, TextInput, focusRing } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenChatMedia: (item: ChatMediaItem) => void;
  onSaveAsCharacter?: (source: SaveCharacterSource) => void;
}

export function TotalGalleryModal({ open, onClose, onOpenChatMedia, onSaveAsCharacter }: Props) {
  const phone = useMediaQuery("(max-width: 720px)");
  const calm = useReducedMotion();
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [sort, setSort] = useState<MediaSort>("newest");
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === "") {
      setQuery("");
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 180);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!open) setLightboxIndex(null);
  }, [open]);

  const library = useMediaLibrary(open, filter, sort, query);
  const groups = useMemo(() => groupMediaByDate(library.items), [library.items]);
  const indexByKey = useMemo(() => {
    const map = new Map<string, number>();
    library.items.forEach((item, idx) => map.set(item.key, idx));
    return map;
  }, [library.items]);

  const allCount = library.images + library.videos;
  const remaining = Math.max(0, library.total - library.items.length);
  const hasActiveFilter = filter !== "all" || query !== "";

  const transition = useTransition(open, {
    from: { o: 0, offset: phone ? 100 : 12, scale: phone ? 1 : 0.98 },
    enter: { o: 1, offset: 0, scale: 1 },
    leave: { o: 0, offset: phone ? 100 : 10, scale: phone ? 1 : 0.98 },
    immediate: calm,
    config: (_item, _index, phase) =>
      phase === "leave" ? { tension: 380, friction: 34 } : { tension: 320, friction: 30 },
  });

  const filters: { id: MediaFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: allCount },
    { id: "image", label: "Photos", count: library.images },
    { id: "video", label: "Videos", count: library.videos },
  ];

  const handleClose = () => {
    if (lightboxIndex !== null) return;
    onClose();
  };

  const handleJump = (item: ChatMediaItem) => {
    setLightboxIndex(null);
    onClose();
    onOpenChatMedia(item);
  };

  const clearFilters = () => {
    setFilter("all");
    setSearchInput("");
    setQuery("");
  };

  const activeLightbox = lightboxIndex !== null && library.items[lightboxIndex] ? lightboxIndex : null;

  return (
    <>
      {transition(
        (style, show) =>
          show && (
            <Dialog static open onClose={handleClose} className="relative z-40">
              <DialogBackdrop
                as={animated.div}
                style={{ opacity: style.o }}
                className="fixed inset-0 bg-black/40 backdrop-blur-[1px]"
              />
              <div
                className={
                  phone
                    ? "fixed inset-x-0 bottom-0 flex justify-center"
                    : "fixed inset-0 flex items-center justify-center p-4"
                }
              >
                <DialogPanel
                  as={animated.div}
                  style={{
                    opacity: phone ? 1 : style.o,
                    transform: phone
                      ? style.offset.to((v) => `translateY(${v}%)`)
                      : style.scale.to((s) => `scale(${s})`),
                  }}
                  className={
                    phone
                      ? "flex h-[92dvh] w-full flex-col rounded-t-3xl border border-b-0 border-border bg-surface text-text shadow-lift"
                      : "flex h-[min(88dvh,54rem)] w-[min(96vw,70rem)] flex-col rounded-2xl border border-border bg-surface text-text shadow-lift"
                  }
                >
                  {phone && (
                    <div aria-hidden="true" className="mx-auto mt-2.5 h-[5px] w-9 shrink-0 rounded-full bg-border" />
                  )}

                  {/* Header */}
                  <div className="flex shrink-0 flex-col gap-3 border-b border-border/80 px-5 pb-3.5 pt-4 max-[720px]:px-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <GalleryIcon width={20} height={20} className="flex-none text-accent" />
                        <DialogTitle as="h2" className="truncate font-display text-xl font-semibold">
                          Gallery
                        </DialogTitle>
                        {!library.isLoading && (
                          <span
                            role="status"
                            aria-live="polite"
                            className="rounded-full bg-bubble px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted"
                          >
                            {library.total} {library.total === 1 ? "item" : "items"}
                          </span>
                        )}
                      </div>

                      <Button
                        variant="bare"
                        type="button"
                        aria-label="Close gallery"
                        onClick={onClose}
                        className="-mr-1 grid size-9 place-items-center rounded-full text-muted hover:bg-bubble hover:text-text max-[720px]:size-11"
                      >
                        <CloseIcon width={18} height={18} />
                      </Button>
                    </div>

                    {/* Controls: Filter, Search, Sort */}
                    <div className="flex flex-wrap items-center gap-2">
                      <div
                        role="group"
                        aria-label="Filter gallery by type"
                        className="inline-grid grid-cols-3 rounded-xl border border-border bg-bg p-0.5 max-[720px]:w-full"
                      >
                        {filters.map((f) => {
                          const active = filter === f.id;
                          return (
                            <button
                              key={f.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() => {
                                setFilter(f.id);
                                setLightboxIndex(null);
                              }}
                              className={`min-h-8 rounded-lg px-3 py-1 text-xs font-medium transition-colors max-[720px]:min-h-10 ${focusRing} ${
                                active ? "bg-surface text-accent shadow-soft" : "text-muted hover:text-text"
                              }`}
                            >
                              {f.label}{" "}
                              <span className="tabular-nums opacity-75">{f.count}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="relative min-w-[12rem] flex-1">
                        <TextInput
                          type="search"
                          aria-label="Search gallery by prompt or chat"
                          placeholder="Search prompts or chats…"
                          value={searchInput}
                          onChange={(e) => setSearchInput(e.target.value)}
                          className="w-full py-1.5 pr-8 text-[13px] max-[720px]:min-h-11 max-[720px]:text-[15px]"
                        />
                        {searchInput && (
                          <button
                            type="button"
                            aria-label="Clear search"
                            onClick={() => {
                              setSearchInput("");
                              setQuery("");
                            }}
                            className={`absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-bubble hover:text-text ${focusRing}`}
                          >
                            <CloseIcon width={14} height={14} />
                          </button>
                        )}
                      </div>

                      <Button
                        variant="bare"
                        type="button"
                        aria-label={`Sort order: ${sort === "newest" ? "newest first" : "oldest first"}. Switch sort order`}
                        title={sort === "newest" ? "Showing newest first" : "Showing oldest first"}
                        onClick={() => {
                          setSort(sort === "newest" ? "oldest" : "newest");
                          setLightboxIndex(null);
                        }}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted hover:bg-bubble hover:text-text max-[720px]:min-h-11"
                      >
                        <SortIcon width={14} height={14} />
                        {sort === "newest" ? "Newest" : "Oldest"}
                      </Button>
                    </div>
                  </div>

                  {/* Body */}
                  <div
                    ref={scrollerRef}
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] pt-3 max-[720px]:px-3.5"
                  >
                    {library.isLoading ? (
                      <div className="grid grid-cols-2 gap-2.5 pt-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                        {Array.from({ length: 10 }, (_, idx) => (
                          <div
                            key={idx}
                            aria-hidden="true"
                            className="aspect-square animate-pulse rounded-xl border border-border/60 bg-bubble/60 motion-reduce:animate-none"
                          />
                        ))}
                      </div>
                    ) : library.error ? (
                      <p role="alert" className="py-12 text-center text-sm text-warn-bar">
                        {library.error.message}
                      </p>
                    ) : library.items.length === 0 ? (
                      <div className="mx-auto my-8 flex max-w-md flex-col items-center gap-2.5 rounded-2xl border border-dashed border-border bg-bubble/35 px-6 py-12 text-center">
                        <span className="grid size-12 place-items-center rounded-full border border-border bg-surface text-muted">
                          <GalleryIcon width={24} height={24} />
                        </span>
                        <p className="font-display text-base font-semibold">
                          {hasActiveFilter ? "No matching media" : "No media yet"}
                        </p>
                        <p className="text-sm text-muted">
                          {hasActiveFilter
                            ? "Try a different search term or switch back to All."
                            : "Images and videos you create or attach in any chat will appear here."}
                        </p>
                        {hasActiveFilter && (
                          <Button variant="secondary" type="button" onClick={clearFilters} className="mt-2">
                            Clear filters
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-5">
                        {groups.map((group) => (
                          <section key={group.key} aria-label={group.label}>
                            <div className="sticky top-0 z-[1] -mx-1 flex items-center justify-between bg-surface/95 px-1 py-1.5 backdrop-blur-sm">
                              <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                                {group.label}
                              </h3>
                              <span className="text-[11px] tabular-nums text-muted/80">{group.items.length}</span>
                            </div>
                            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                              {group.items.map((item) => (
                                <TotalMediaTile
                                  key={item.key}
                                  item={item}
                                  onSelect={() => setLightboxIndex(indexByKey.get(item.key) ?? 0)}
                                  onJump={() => handleJump(item)}
                                />
                              ))}
                            </div>
                          </section>
                        ))}

                        {library.hasMore && (
                          <div className="flex justify-center pt-2">
                            <Button
                              variant="secondary"
                              type="button"
                              loading={library.isFetchingNextPage}
                              onClick={() => void library.loadMore()}
                              className="min-h-10 px-5"
                            >
                              Load more{remaining > 0 ? ` (${remaining} remaining)` : ""}
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </DialogPanel>
              </div>
            </Dialog>
          ),
      )}

      {activeLightbox !== null && (
        <MediaLightbox
          items={library.items}
          index={activeLightbox}
          onIndexChange={setLightboxIndex}
          showChatOrigin
          onSaveAsCharacter={
            onSaveAsCharacter
              ? (item) => {
                  if (!item.chatId) return;
                  setLightboxIndex(null);
                  onClose();
                  onSaveAsCharacter({ chatId: item.chatId, imageId: item.id, url: item.url, prompt: item.prompt });
                }
              : undefined
          }
          onSaveAsShot={
            onSaveAsCharacter
              ? (prompt) => {
                  setLightboxIndex(null);
                  onClose();
                  openNewShot(prompt);
                }
              : undefined
          }
          onJumpToMessage={handleJump}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}
