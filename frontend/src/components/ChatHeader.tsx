import type { ChatModelBody } from "../types";
import { BookIcon, GalleryIcon, MenuIcon } from "./icons";
import { ProviderSwitcher } from "./ProviderSwitcher";
import { Button, PressButton, focusRing } from "./ui";

interface Props {
  title: string;
  currentId: string | null;
  unreadCount: number;
  mediaCount: number;
  galleryOpen: boolean;
  showNoStyleHint: boolean;
  creatingChat: boolean;
  pendingModel: ChatModelBody | null;
  onPendingModel: (pick: ChatModelBody | null) => void;
  onOpenMenu: () => void;
  onOpenGallery: () => void;
  onOpenStory: () => void;
  onOpenVisuals: () => void;
  onManageProviders: () => void;
}

export function ChatHeader({
  title,
  currentId,
  unreadCount,
  mediaCount,
  galleryOpen,
  showNoStyleHint,
  creatingChat,
  pendingModel,
  onPendingModel,
  onOpenMenu,
  onOpenGallery,
  onOpenStory,
  onOpenVisuals,
  onManageProviders,
}: Props) {
  const mediaLabel = mediaCount === 1 ? "Media gallery (1 item)" : `Media gallery (${mediaCount} items)`;
  const badgeText = mediaCount > 99 ? "99+" : String(mediaCount);

  return (
    /* backdrop-blur makes the header its own stacking context; without a z-index the model popover paints under the composer and tiles. Stays below the drawer overlay (z-10). */
    /* On phones the header drops the blur (costly to repaint while the keyboard moves) for a solid bg, and order-first keeps it above the meter, which is later in the DOM. */
    <header
      className={`relative z-[5] flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border/70 px-5 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] backdrop-blur max-[720px]:order-first max-[720px]:grid ${
        mediaCount > 0 ? "max-[720px]:grid-cols-[44px_1fr_auto]" : "max-[720px]:grid-cols-[44px_1fr_44px]"
      } max-[720px]:gap-y-0 max-[720px]:border-b-0 max-[720px]:bg-bg max-[720px]:px-2.5 max-[720px]:pb-2 max-[720px]:pt-[calc(0.375rem+env(safe-area-inset-top,0px))] max-[720px]:backdrop-blur-none`}
    >
      <PressButton
        type="button"
        aria-label={unreadCount > 0 ? `Open chats (${unreadCount} unread)` : "Open chats"}
        onClick={onOpenMenu}
        className="relative flex items-center justify-center rounded-xl p-2 text-muted hover:bg-bubble focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[720px]:col-start-1 max-[720px]:row-span-2 max-[720px]:row-start-1 max-[720px]:size-11 max-[720px]:rounded-full max-[720px]:border max-[720px]:border-border max-[720px]:bg-surface max-[720px]:p-0 max-[720px]:text-text min-[721px]:hidden"
      >
        <MenuIcon />
        {unreadCount > 0 && (
          <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-accent ring-2 ring-surface" />
        )}
      </PressButton>

      <h1
        title={title}
        className="min-w-0 flex-1 truncate font-display text-lg font-semibold max-[720px]:col-start-2 max-[720px]:row-start-1 max-[720px]:text-center max-[720px]:text-base"
      >
        {title}
      </h1>

      {showNoStyleHint && (
        <Button variant="link" onClick={onOpenVisuals} className="text-xs max-[720px]:col-start-2 max-[720px]:row-start-3">
          No style set
        </Button>
      )}

      <div className="flex flex-none items-center gap-1 max-[720px]:col-start-3 max-[720px]:row-span-2 max-[720px]:row-start-1 max-[720px]:gap-1.5">
        {mediaCount > 0 && (
          <PressButton
            type="button"
            press={0.96}
            aria-label={mediaLabel}
            aria-expanded={galleryOpen}
            aria-haspopup="dialog"
            title="Browse all images and videos in this chat"
            onClick={onOpenGallery}
            className={`relative flex flex-none items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors max-[720px]:size-11 max-[720px]:rounded-full max-[720px]:border max-[720px]:border-border max-[720px]:bg-surface max-[720px]:p-0 ${
              galleryOpen
                ? "bg-accent/15 text-accent max-[720px]:border-accent/50 max-[720px]:text-accent"
                : "text-muted hover:bg-bubble hover:text-text max-[720px]:text-text"
            } ${focusRing}`}
          >
            <GalleryIcon width={16} height={16} className="max-[720px]:size-[20px]" />
            <span className="max-[720px]:hidden">Media</span>
            <span
              aria-hidden="true"
              className={`rounded-full px-1.5 py-px text-[11px] font-semibold leading-tight tabular-nums max-[720px]:absolute max-[720px]:-right-0.5 max-[720px]:-top-0.5 max-[720px]:min-w-[18px] max-[720px]:px-1 max-[720px]:py-0.5 max-[720px]:text-[10px] max-[720px]:ring-2 max-[720px]:ring-bg ${
                galleryOpen
                  ? "bg-accent text-on-accent"
                  : "bg-bubble text-text max-[720px]:bg-accent max-[720px]:text-on-accent"
              }`}
            >
              {badgeText}
            </span>
          </PressButton>
        )}

        <Button
          variant="bare"
          type="button"
          aria-label="Story"
          title="Story bible, lore and summary"
          disabled={creatingChat}
          onClick={onOpenStory}
          className="flex flex-none items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] text-muted hover:bg-bubble hover:text-text disabled:opacity-60 max-[720px]:size-11 max-[720px]:rounded-full max-[720px]:border max-[720px]:border-border max-[720px]:bg-surface max-[720px]:p-0 max-[720px]:text-text"
        >
          <BookIcon width={16} height={16} className="max-[720px]:size-[22px]" />
          <span className="max-[720px]:hidden">Story</span>
        </Button>
      </div>

      <div className="min-w-0 max-[720px]:col-start-2 max-[720px]:row-start-2 max-[720px]:justify-self-center">
        <ProviderSwitcher
          chatId={currentId}
          pendingModel={pendingModel}
          onPendingModel={onPendingModel}
          onManage={onManageProviders}
        />
      </div>
    </header>
  );
}
