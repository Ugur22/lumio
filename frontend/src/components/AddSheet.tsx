import { MAX_IMAGES } from "../lib/images";
import { clipLimitsLabel, DEFAULT_CLIP_LIMITS, type ReferenceClipLimits } from "../lib/videoUploads";
import { BrushIcon, GalleryIcon, GlobeIcon, PaperclipIcon, UsersIcon, VideoIcon } from "./icons";
import { BottomSheet } from "./ui";

const sheetRow =
  "flex min-h-[60px] w-full items-center gap-3.5 border-t border-border py-2 text-left text-[16px] leading-[1.3] focus-visible:rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

// Switch drawn from aria-pressed on the row, so the button stays the single source of truth.
const sw =
  "relative h-7 w-[46px] flex-none rounded-full bg-border transition-colors duration-200 motion-reduce:transition-none after:absolute after:left-[3px] after:top-[3px] after:size-[22px] after:rounded-full after:bg-surface after:shadow-soft after:transition-transform after:duration-200 motion-reduce:after:transition-none group-aria-pressed/row:bg-accent group-aria-pressed/row:after:translate-x-[18px]";

function SheetText({ title, hint }: { title: string; hint: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      {title}
      <small className="text-[13px] text-muted">{hint}</small>
    </span>
  );
}

function FromChatsRow({ onClick }: { onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className={sheetRow}>
        <GalleryIcon width={24} height={24} className="flex-none text-muted" />
        <SheetText title="From your chats" hint="Pictures already in Lumio." />
      </button>
    </li>
  );
}

interface SourceProps {
  open: boolean;
  onClose: () => void;
  onAttach: () => void;
  onFromChats: () => void;
}

export function ImageSourceSheet({ open, onClose, onAttach, onFromChats }: SourceProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title="Attach images" eyebrow>
      <ul className="flex flex-col">
        <li>
          <button type="button" onClick={onAttach} className={`${sheetRow} border-t-0`}>
            <PaperclipIcon width={24} height={24} className="flex-none text-muted" />
            <SheetText title="From this device" hint={`Up to ${MAX_IMAGES} per message.`} />
          </button>
        </li>
        <FromChatsRow onClick={onFromChats} />
      </ul>
    </BottomSheet>
  );
}

interface SheetProps {
  open: boolean;
  onClose: () => void;
  vision: boolean;
  providerName: string | null;
  unsupported: string;
  web: boolean;
  illustrate: boolean;
  canIllustrate: boolean;
  video?: boolean;
  canVideo?: boolean;
  canAttachVideo?: boolean;
  videoLimits?: ReferenceClipLimits;
  canCharacters?: boolean;
  activeCharactersCount?: number;
  // Closes the sheet and opens the picker; only called when the provider reads images.
  onAttach: () => void;
  onFromChats: () => void;
  onAttachVideo?: () => void;
  onCharacters?: () => void;
  onWeb: () => void;
  onIllustrate: () => void;
  onVideo?: () => void;
}

export function AddSheet({ open, onClose, vision, providerName, unsupported, web, illustrate, canIllustrate, video = false, canVideo = false, canAttachVideo = false, videoLimits = DEFAULT_CLIP_LIMITS, canCharacters = false, activeCharactersCount = 0, onAttach, onFromChats, onAttachVideo, onCharacters, onWeb, onIllustrate, onVideo }: SheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title="Add to message" eyebrow>
      <ul className="flex flex-col">
        <li>
          {/* aria-disabled, not disabled: it stays focusable so the reason is reachable. */}
          <button
            type="button"
            aria-disabled={!vision}
            onClick={() => vision && onAttach()}
            className={`${sheetRow} border-t-0 ${vision ? "" : "cursor-not-allowed opacity-50"}`}
          >
            <PaperclipIcon width={24} height={24} className="flex-none text-muted" />
            <SheetText title="Attach images" hint={vision ? `Up to ${MAX_IMAGES}. ${providerName ?? "This provider"} can read them.` : unsupported} />
          </button>
        </li>
        {vision && <FromChatsRow onClick={onFromChats} />}
        {canAttachVideo && onAttachVideo && (
          <li>
            <button type="button" onClick={onAttachVideo} className={sheetRow}>
              <VideoIcon width={24} height={24} className="flex-none text-muted" />
              <SheetText title="Attach reference videos" hint={`Up to 5 MP4/MOV clips (${clipLimitsLabel(videoLimits)}).`} />
            </button>
          </li>
        )}
        <li>
          <button type="button" aria-pressed={web} onClick={onWeb} className={`${sheetRow} group/row`}>
            <GlobeIcon width={24} height={24} className="flex-none text-muted" />
            <SheetText title="Search the web" hint="Looks it up first, then answers." />
            <span aria-hidden="true" className={sw} />
          </button>
        </li>
        {canIllustrate && (
          <li>
            <button type="button" aria-pressed={illustrate} onClick={onIllustrate} className={`${sheetRow} group/row`}>
              <BrushIcon width={24} height={24} className="flex-none text-muted" />
              <SheetText title="Illustrate the reply" hint="Adds pictures until you turn it off." />
              <span aria-hidden="true" className={sw} />
            </button>
          </li>
        )}
        {canCharacters && onCharacters && (
          <li>
            <button type="button" onClick={onCharacters} className={sheetRow}>
              <UsersIcon width={24} height={24} className="flex-none text-muted" />
              <SheetText
                title={activeCharactersCount > 0 ? `Characters (${activeCharactersCount} active)` : "Characters"}
                hint="Pin saved characters to this chat or pick for this message."
              />
            </button>
          </li>
        )}
        {canVideo && onVideo && (
          <li>
            <button type="button" aria-pressed={video} onClick={onVideo} className={`${sheetRow} group/row`}>
              <VideoIcon width={24} height={24} className="flex-none text-muted" />
              <SheetText title="Create videos" hint="Writes video prompts when you ask for a video." />
              <span aria-hidden="true" className={sw} />
            </button>
          </li>
        )}
      </ul>
    </BottomSheet>
  );
}
