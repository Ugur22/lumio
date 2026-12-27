import type { useChatMediaViewer } from "../hooks/useChatMediaViewer";
import type { ChatSummary, Profile, Visuals } from "../types";
import { MediaGalleryPanel } from "./MediaGalleryPanel";
import { MediaLightbox } from "./MediaLightbox";
import { ProvidersDialog } from "./ProvidersDialog";
import { StoryDialog, type StoryTab } from "./StoryDialog";
import { ConfirmDialog, PromptDialog } from "./ui";
import { VisualsPanel } from "./VisualsPanel";

interface Props {
  currentId: string | null;
  activeProfile: Profile | undefined;
  bible: string;
  visuals: Visuals | undefined;
  visualsError: Error | null;
  visualsOpen: boolean;
  onCloseVisuals: () => void;
  settingsOpen: boolean;
  onCloseSettings: () => void;
  renaming: ChatSummary | null;
  onRenameSubmit: (id: string, title: string) => void;
  onCancelRename: () => void;
  deleting: ChatSummary | null;
  onConfirmDelete: (chat: ChatSummary) => void;
  onCancelDelete: () => void;
  story: { open: boolean; tab: StoryTab };
  onCloseStory: () => void;
  media: ReturnType<typeof useChatMediaViewer>;
}

export function ChatDialogs({
  currentId,
  activeProfile,
  bible,
  visuals,
  visualsError,
  visualsOpen,
  onCloseVisuals,
  settingsOpen,
  onCloseSettings,
  renaming,
  onRenameSubmit,
  onCancelRename,
  deleting,
  onConfirmDelete,
  onCancelDelete,
  story,
  onCloseStory,
  media,
}: Props) {
  return (
    <>
      {currentId && (
        <VisualsPanel
          key={currentId}
          open={visualsOpen}
          onClose={onCloseVisuals}
          chatId={currentId}
          profile={activeProfile}
          bible={bible}
          visuals={visuals}
          error={visualsError}
        />
      )}
      <ProvidersDialog open={settingsOpen} onClose={onCloseSettings} />
      <PromptDialog
        open={renaming !== null}
        title="Rename chat"
        label="Title"
        initialValue={renaming?.title ?? ""}
        submitLabel="Rename"
        maxLength={100}
        onSubmit={(title) => {
          if (renaming) onRenameSubmit(renaming.id, title);
          onCancelRename();
        }}
        onCancel={onCancelRename}
      />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this chat?"
        description={deleting ? `"${deleting.title}" and its messages will be removed.` : undefined}
        confirmLabel="Delete"
        danger
        onConfirm={() => deleting && onConfirmDelete(deleting)}
        onCancel={onCancelDelete}
      />
      <StoryDialog open={story.open} chatId={currentId} tab={story.tab} onClose={onCloseStory} />
      <MediaGalleryPanel
        open={media.galleryOpen}
        suspended={media.lightbox !== null}
        items={media.items}
        filter={media.filter}
        sort={media.sort}
        onFilterChange={media.setFilter}
        onSortChange={media.setSort}
        onSelect={media.openFromGallery}
        onJumpToMessage={media.jumpToMessage}
        onClose={() => media.setGalleryOpen(false)}
      />
      {media.lightbox && (
        <MediaLightbox
          items={media.lightbox.items}
          index={media.lightbox.index}
          onIndexChange={media.setLightboxIndex}
          getOrigin={media.lightbox.getOrigin}
          showGridButton={!media.lightbox.fromGallery && media.items.length > 1}
          onOpenGallery={media.switchToGallery}
          onJumpToMessage={media.jumpToMessage}
          onClose={media.closeLightbox}
        />
      )}
    </>
  );
}
