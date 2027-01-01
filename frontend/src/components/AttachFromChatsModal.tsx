import { DialogTitle } from "@headlessui/react";
import { useState } from "react";
import { useAttachPicker } from "../hooks/useAttachPicker";
import type { ChatMediaItem } from "../lib/chatMedia";
import type { AttachScope } from "../lib/imagePicks";
import { MAX_IMAGES } from "../lib/images";
import { AttachPictureTile } from "./AttachPictureTile";
import { GalleryFrame } from "./GalleryFrame";
import { GalleryLoadMore, GallerySegments, GallerySkeletonTiles } from "./GalleryGrid";
import { GallerySearchField } from "./GallerySearchField";
import { GalleryIcon } from "./icons";
import { Button } from "./ui";

interface Props {
  open: boolean;
  chatId: string | null;
  freePlaces: number;
  onAdd: (items: readonly ChatMediaItem[]) => void;
  onClose: () => void;
}

const SCOPES: readonly { id: AttachScope; label: string }[] = [
  { id: "chat", label: "This chat" },
  { id: "all", label: "All chats" },
];

const grid = "grid grid-cols-3 gap-2.5 md:grid-cols-4 lg:grid-cols-5";

export function AttachFromChatsModal({ open, onClose, ...rest }: Props) {
  return (
    <GalleryFrame open={open} onClose={onClose}>
      <PickerBody {...rest} onClose={onClose} />
    </GalleryFrame>
  );
}

function PickerBody({ chatId, freePlaces, onAdd, onClose }: Omit<Props, "open">) {
  const [maxAtOpen] = useState(freePlaces);
  const picker = useAttachPicker(chatId, maxAtOpen);
  const { scope, library, picks } = picker;
  const all = scope === "all";
  const items = all ? library.items : picker.chatItems;
  const loading = all ? library.isLoading : picker.chatLoading;
  const error = all ? library.error : null;
  const full = picks.length >= maxAtOpen;

  return (
    <>
      <div className="flex shrink-0 flex-col gap-3 border-b border-border/80 px-5 pb-3.5 pt-4 max-[720px]:px-4">
        <div className="flex items-baseline justify-between gap-3">
          <DialogTitle as="h2" className="truncate font-display text-xl font-semibold">
            Add pictures
          </DialogTitle>
          <span role="status" className="flex-none text-xs tabular-nums text-muted">
            {full ? `Limit of ${MAX_IMAGES} per message reached` : `${picks.length} of ${maxAtOpen} selected`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {chatId && (
            <GallerySegments label="Where to look" options={SCOPES} value={scope} onChange={picker.setScope} />
          )}
          {all && <GallerySearchField value={picker.search} onChange={picker.setSearch} />}
        </div>
      </div>

      <div key={scope} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 max-[720px]:px-3.5">
        {error && (
          <div role="alert" className="mb-4 flex items-center justify-center gap-3 text-sm text-warn-bar">
            <span>{error.message}</span>
            <Button variant="secondary" type="button" loading={library.isFetching} onClick={() => void library.retry()}>
              Try again
            </Button>
          </div>
        )}
        {loading ? (
          <div role="status" aria-label="Loading pictures" className={grid}>
            <GallerySkeletonTiles />
          </div>
        ) : items.length > 0 ? (
          <div className={grid}>
            {items.map((item) => (
              <AttachPictureTile
                key={item.key}
                item={item}
                pickNumber={picker.numbers.get(item.id)}
                full={full}
                onToggle={picker.toggle}
              />
            ))}
          </div>
        ) : error ? null : (
          <EmptyState all={all} searching={all && picker.query !== ""} />
        )}
        {all && !loading && <GalleryLoadMore library={library} className="pt-5" />}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t border-border/80 px-5 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-3 max-[720px]:px-4">
        <Button variant="secondary" type="button" onClick={onClose} className="min-h-10">
          Cancel
        </Button>
        <Button variant="primary" type="button" disabled={picks.length === 0} onClick={() => onAdd(picks)} className="min-h-10 tabular-nums">
          Add{picks.length > 0 ? ` (${picks.length})` : ""}
        </Button>
      </div>
    </>
  );
}

function EmptyState({ all, searching }: { all: boolean; searching: boolean }) {
  const title = searching ? "No matching pictures" : all ? "No pictures yet" : "No pictures in this chat";
  const hint = searching
    ? "Try a different search term."
    : all
    ? "Pictures you create or attach in any chat will appear here."
    : "Switch to All chats to pick one from elsewhere.";
  return (
    <div className="mx-auto my-8 flex max-w-md flex-col items-center gap-2.5 px-6 py-12 text-center">
      <GalleryIcon width={24} height={24} className="text-muted" />
      <p className="font-display text-base font-semibold">{title}</p>
      <p className="text-sm text-muted">{hint}</p>
    </div>
  );
}
