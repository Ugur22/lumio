import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { MAX_IMAGES } from "../lib/images";
import { clipLimitsLabel, DEFAULT_CLIP_LIMITS, type ReferenceClipLimits } from "../lib/videoUploads";
import type { Character } from "../types";
import { CharacterPickerButton } from "./CharacterPicker";
import { Tip, toolBase, toolGhost, toolOn } from "./ComposerParts";
import { BrushIcon, CheckIcon, CloseIcon, GalleryIcon, GlobeIcon, PaperclipIcon, PlusIcon, VideoIcon } from "./icons";
import { PressButton, focusRing } from "./ui";

interface Props {
  web: boolean;
  onWeb: () => void;
  illustrate: boolean;
  onIllustrate: () => void;
  canIllustrate: boolean;
  video?: boolean;
  onVideo?: () => void;
  canVideo?: boolean;
  canAttachVideo?: boolean;
  videoLimits?: ReferenceClipLimits;
  vision: boolean;
  imageOnly?: boolean;
  videoOnly?: boolean;
  unsupported: string;
  locked: boolean;
  placement?: "up" | "down";
  showCharacters?: boolean;
  characters?: Character[];
  pinnedCharacterIds?: string[];
  pickedCharacterIds?: string[];
  onTogglePickCharacter?: (id: string) => void;
  onTogglePinCharacter?: (id: string) => void;
  onManageCharacters?: () => void;
  onAttach: () => void;
  onFromChats: () => void;
  onAttachVideo?: () => void;
}

const menuRow = `flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-bubble ${focusRing}`;

function ActivePill({
  label,
  ariaLabel,
  icon,
  onClear,
}: {
  label: string;
  ariaLabel: string;
  icon: React.ReactNode;
  onClear: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClear}
      className={`${toolBase} ${toolOn} gap-1.5 pl-2.5 pr-2 text-[13px] font-medium hover:bg-accent/20`}
    >
      {icon}
      <span>{label}</span>
      <CloseIcon width={12} height={12} className="opacity-75" />
    </button>
  );
}

export function ComposerTools({
  web,
  onWeb,
  illustrate,
  onIllustrate,
  canIllustrate,
  video = false,
  onVideo,
  canVideo = false,
  canAttachVideo = false,
  videoLimits = DEFAULT_CLIP_LIMITS,
  vision,
  imageOnly = false,
  videoOnly = false,
  unsupported,
  locked,
  placement = "up",
  showCharacters = false,
  characters = [],
  pinnedCharacterIds = [],
  pickedCharacterIds = [],
  onTogglePickCharacter,
  onTogglePinCharacter,
  onManageCharacters,
  onAttach,
  onFromChats,
  onAttachVideo,
}: Props) {
  const mediaOnly = imageOnly || videoOnly;
  const charactersControl =
    showCharacters && onTogglePickCharacter && onTogglePinCharacter && onManageCharacters ? (
      <CharacterPickerButton
        characters={characters}
        pinnedIds={pinnedCharacterIds}
        pickedIds={pickedCharacterIds}
        locked={locked}
        placement={placement}
        showLabel={!mediaOnly}
        onTogglePick={onTogglePickCharacter}
        onTogglePin={onTogglePinCharacter}
        onManage={onManageCharacters}
      />
    ) : null;

  // Dedicated image/video-only profiles only have 1-2 attachment icons, so keep them one click away.
  if (mediaOnly) {
    return (
      <>
        {(!videoOnly || canAttachVideo) && (
          <div className="group/tip flex-none">
            <PressButton
              type="button"
              aria-label="Attach images"
              aria-disabled={!vision}
              disabled={locked}
              aria-describedby="image-tip"
              onClick={onAttach}
              hover={vision ? 1.04 : 1}
              press={vision ? 0.94 : 1}
              className={`${toolBase} ${toolGhost} w-8 disabled:cursor-not-allowed disabled:opacity-50 ${vision ? "" : "cursor-not-allowed opacity-50"}`}
            >
              <PaperclipIcon size={16} />
            </PressButton>
            <Tip id="image-tip" title={vision ? "Attach images" : "Images not available"}>
              {vision
                ? videoOnly
                  ? `Choose up to ${MAX_IMAGES} reference images (or a first frame to animate), or paste or drop them here for your video.`
                  : `Choose up to ${MAX_IMAGES} reference images, or paste or drop them here. Seedream uses them as visual references (+$0.008 each).`
                : unsupported}
            </Tip>
          </div>
        )}
        {vision && (
          <div className="group/tip flex-none">
            <PressButton
              type="button"
              aria-label="Attach from your chats"
              disabled={locked}
              aria-describedby="from-chats-tip"
              onClick={onFromChats}
              hover={1.04}
              press={0.94}
              className={`${toolBase} ${toolGhost} w-8 disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <GalleryIcon size={16} />
            </PressButton>
            <Tip id="from-chats-tip" title="From your chats">
              Pick pictures that are already in this chat or any other.
            </Tip>
          </div>
        )}
        {canAttachVideo && onAttachVideo && (
          <div className="group/tip flex-none">
            <PressButton
              type="button"
              aria-label="Attach reference videos"
              disabled={locked}
              aria-describedby="video-attach-tip"
              onClick={onAttachVideo}
              hover={1.04}
              press={0.94}
              className={`${toolBase} ${toolGhost} w-8 disabled:cursor-not-allowed disabled:opacity-50`}
            >
              <VideoIcon size={16} />
            </PressButton>
            <Tip id="video-attach-tip" title="Attach reference videos">
              Choose up to 5 MP4 or MOV clips ({clipLimitsLabel(videoLimits)}; max 100 MB per file), or paste or drop them here as references.
            </Tip>
          </div>
        )}
        {charactersControl}
      </>
    );
  }

  return (
    <>
      <Popover className="flex-none">
        {({ open, close }) => (
          <>
            <PopoverButton
              disabled={locked}
              aria-label="Add to message"
              className={`${toolBase} w-8 disabled:cursor-not-allowed disabled:opacity-50 ${
                open ? toolOn : "border-border/80 bg-bg/50 text-muted hover:border-border hover:bg-bubble hover:text-text"
              }`}
            >
              <PlusIcon size={17} strokeWidth={2} className={`transition-transform duration-150 ${open ? "rotate-45" : ""}`} />
            </PopoverButton>
            <PopoverPanel
              className={`absolute left-0 z-40 w-[min(17rem,calc(100vw-2rem))] rounded-2xl border border-border/90 bg-surface p-1.5 text-left shadow-lift ${
                placement === "down" ? "top-full mt-2" : "bottom-full mb-2"
              }`}
            >
              <div role="group" aria-label="Message tools" className="flex flex-col gap-0.5">
                <button
                  type="button"
                  aria-label="Attach images"
                  aria-disabled={!vision}
                  onClick={() => {
                    onAttach();
                    if (vision) close();
                  }}
                  className={`${menuRow} ${vision ? "text-text" : "cursor-not-allowed text-muted opacity-60"}`}
                >
                  <PaperclipIcon size={16} className="flex-none text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">Add photos</span>
                    {!vision && <span className="block text-[11px] leading-snug text-muted">{unsupported}</span>}
                  </span>
                </button>

                {vision && (
                  <button
                    type="button"
                    aria-label="Attach from your chats"
                    onClick={() => {
                      close();
                      onFromChats();
                    }}
                    className={`${menuRow} text-text`}
                  >
                    <GalleryIcon size={16} className="flex-none text-muted" />
                    <span className="min-w-0 flex-1 font-medium">From your chats</span>
                  </button>
                )}

                {canAttachVideo && onAttachVideo && (
                  <button
                    type="button"
                    aria-label="Attach reference videos"
                    onClick={() => {
                      onAttachVideo();
                      close();
                    }}
                    className={`${menuRow} text-text`}
                  >
                    <VideoIcon size={16} className="flex-none text-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">Add reference videos</span>
                      <span className="block text-[11px] text-muted">{clipLimitsLabel(videoLimits)}</span>
                    </span>
                  </button>
                )}

                <div role="separator" className="my-1 border-t border-border/70" />

                <button
                  type="button"
                  aria-label="Search the web"
                  aria-pressed={web}
                  onClick={() => {
                    onWeb();
                    close();
                  }}
                  className={`${menuRow} ${web ? "bg-accent/10 text-accent" : "text-text"}`}
                >
                  <GlobeIcon size={16} className={`flex-none ${web ? "text-accent" : "text-muted"}`} />
                  <span className="min-w-0 flex-1 font-medium">Web search</span>
                  {web && <CheckIcon width={15} height={15} className="flex-none text-accent" />}
                </button>

                {canIllustrate && (
                  <button
                    type="button"
                    aria-label="Illustrate the reply"
                    aria-pressed={illustrate}
                    onClick={() => {
                      onIllustrate();
                      close();
                    }}
                    className={`${menuRow} ${illustrate ? "bg-accent/10 text-accent" : "text-text"}`}
                  >
                    <BrushIcon size={16} className={`flex-none ${illustrate ? "text-accent" : "text-muted"}`} />
                    <span className="min-w-0 flex-1 font-medium">Illustrate</span>
                    {illustrate && <CheckIcon width={15} height={15} className="flex-none text-accent" />}
                  </button>
                )}

                {canVideo && onVideo && (
                  <button
                    type="button"
                    aria-label="Create videos from replies"
                    aria-pressed={video}
                    onClick={() => {
                      onVideo();
                      close();
                    }}
                    className={`${menuRow} ${video ? "bg-accent/10 text-accent" : "text-text"}`}
                  >
                    <VideoIcon size={16} className={`flex-none ${video ? "text-accent" : "text-muted"}`} />
                    <span className="min-w-0 flex-1 font-medium">Create videos</span>
                    {video && <CheckIcon width={15} height={15} className="flex-none text-accent" />}
                  </button>
                )}
              </div>
            </PopoverPanel>
          </>
        )}
      </Popover>

      {charactersControl}

      {web && (
        <ActivePill label="Web" ariaLabel="Turn off web search" icon={<GlobeIcon size={14} />} onClear={onWeb} />
      )}
      {canIllustrate && illustrate && (
        <ActivePill label="Illustrate" ariaLabel="Turn off illustrate" icon={<BrushIcon size={14} />} onClear={onIllustrate} />
      )}
      {canVideo && video && onVideo && (
        <ActivePill label="Video" ariaLabel="Turn off video" icon={<VideoIcon size={14} />} onClear={onVideo} />
      )}
    </>
  );
}
