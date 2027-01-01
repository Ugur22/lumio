import type { useChatMediaViewer } from "../hooks/useChatMediaViewer";
import { useMediaLibraryInvalidation } from "../hooks/useMediaLibrary";
import { openNewShot } from "../store/shots";
import type { ChatSummary, Profile, Visuals } from "../types";
import { CharactersDialog } from "./CharactersDialog";
import { MediaGalleryPanel } from "./MediaGalleryPanel";
import { MediaLightbox } from "./MediaLightbox";
import { ProvidersDialog } from "./ProvidersDialog";
import { SaveCharacterModal, type SaveCharacterSource } from "./SaveCharacterModal";
import { SettingsDialog } from "./SettingsDialog";
import { ShotsDialog } from "./ShotsDialog";
import { StoryDialog, type StoryTab } from "./StoryDialog";
import { TotalGalleryModal } from "./TotalGalleryModal";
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
  charactersOpen?: boolean;
  onOpenCharacters?: () => void;
  onCloseCharacters?: () => void;
  pinnedCharacterIds?: string[];
  onTogglePinCharacter?: (id: string) => void;
  savingCharacter?: SaveCharacterSource | null;
  onOpenSaveCharacter?: (source: SaveCharacterSource) => void;
  onCloseSaveCharacter?: () => void;
  settingsOpen: boolean;
  onCloseSettings: () => void;
  appSettingsOpen: boolean;
  onCloseAppSettings: () => void;
  onOpenArchivedChat: (id: string) => void;
  onRestoreChat: (chat: ChatSummary) => void;
  onDeleteArchivedChat: (chat: ChatSummary) => void;
  renaming: ChatSummary | null;
  onRenameSubmit: (id: string, title: string) => void;
  onCancelRename: () => void;
  deleting: ChatSummary | null;
  onConfirmDelete: (chat: ChatSummary) => void;
  onCancelDelete: () => void;
  story: { open: boolean; tab: StoryTab };
  onCloseStory: () => void;
  totalGalleryOpen?: boolean;
  onCloseTotalGallery?: () => void;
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
  charactersOpen = false,
  onOpenCharacters,
  onCloseCharacters,
  pinnedCharacterIds = [],
  onTogglePinCharacter,
  savingCharacter = null,
  onOpenSaveCharacter,
  onCloseSaveCharacter,
  settingsOpen,
  onCloseSettings,
  appSettingsOpen,
  onCloseAppSettings,
  onOpenArchivedChat,
  onRestoreChat,
  onDeleteArchivedChat,
  renaming,
  onRenameSubmit,
  onCancelRename,
  deleting,
  onConfirmDelete,
  onCancelDelete,
  story,
  onCloseStory,
  totalGalleryOpen = false,
  onCloseTotalGallery,
  media,
}: Props) {
  useMediaLibraryInvalidation();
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
          onOpenCharacters={onOpenCharacters}
        />
      )}
      {onCloseCharacters && (
        <CharactersDialog
          open={charactersOpen}
          onClose={onCloseCharacters}
          pinnedIds={pinnedCharacterIds}
          onTogglePin={onTogglePinCharacter}
        />
      )}
      {onCloseSaveCharacter && <SaveCharacterModal source={savingCharacter} onClose={onCloseSaveCharacter} />}
      <ShotsDialog />
      <ProvidersDialog open={settingsOpen} onClose={onCloseSettings} />
      <SettingsDialog
        open={appSettingsOpen}
        onClose={onCloseAppSettings}
        onOpenChat={onOpenArchivedChat}
        onRestoreChat={onRestoreChat}
        onDeleteChat={onDeleteArchivedChat}
      />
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
      {onCloseTotalGallery && (
        <TotalGalleryModal
          open={totalGalleryOpen}
          onClose={onCloseTotalGallery}
          onOpenChatMedia={media.jumpToMessage}
          onSaveAsCharacter={onOpenSaveCharacter}
        />
      )}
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
          onSaveAsCharacter={
            currentId && onOpenSaveCharacter
              ? (item) => {
                  media.closeLightbox();
                  onOpenSaveCharacter({ chatId: currentId, imageId: item.id, url: item.url, prompt: item.prompt });
                }
              : undefined
          }
          onSaveAsShot={
            onOpenSaveCharacter
              ? (prompt) => {
                  media.closeLightbox();
                  openNewShot(prompt);
                }
              : undefined
          }
          onJumpToMessage={media.jumpToMessage}
          onClose={media.closeLightbox}
        />
      )}
    </>
  );
}
