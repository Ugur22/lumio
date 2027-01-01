import { DialogTitle } from "@headlessui/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useGallerySearch } from "../hooks/useGallerySearch";
import { useMediaLibrary } from "../hooks/useMediaLibrary";
import {
  groupMediaByDate,
  type ChatMediaItem,
  type MediaFilter,
  type MediaSort,
} from "../lib/chatMedia";
import { openNewShot } from "../store/shots";
import { GalleryFrame } from "./GalleryFrame";
import { GalleryLoadMore, GallerySegments, GallerySkeletonTiles } from "./GalleryGrid";
import { GallerySearchField } from "./GallerySearchField";
import { CloseIcon, GalleryIcon, SortIcon } from "./icons";
import { MediaLightbox } from "./MediaLightbox";
import type { SaveCharacterSource } from "./SaveCharacterModal";
import { TotalMediaTile } from "./TotalMediaTile";
import { Button } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenChatMedia: (item: ChatMediaItem) => void;
  onSaveAsCharacter?: (source: SaveCharacterSource) => void;
}

export function TotalGalleryModal({ open, onClose, onOpenChatMedia, onSaveAsCharacter }: Props) {
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [sort, setSort] = useState<MediaSort>("newest");
  const { search, query, setSearch } = useGallerySearch();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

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
  const hasActiveFilter = filter !== "all" || query !== "";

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
    setSearch("");
  };

  const activeLightbox = lightboxIndex !== null && library.items[lightboxIndex] ? lightboxIndex : null;

  return (
    <>
      <GalleryFrame open={open} onClose={handleClose}>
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
            <GallerySegments
              label="Filter gallery by type"
              options={filters}
              value={filter}
              onChange={(next) => {
                setFilter(next);
                setLightboxIndex(null);
              }}
            />

            <GallerySearchField value={search} onChange={setSearch} />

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
              <GallerySkeletonTiles />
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

              <GalleryLoadMore library={library} className="pt-2" />
            </div>
          )}
        </div>
      </GalleryFrame>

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
