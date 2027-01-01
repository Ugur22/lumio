import type { RefObject } from "react";
import { routeMixedFiles } from "../lib/composerKeys";
import { ACCEPT_ATTR } from "../lib/images";
import { VIDEO_ACCEPT_ATTR } from "../lib/videoUploads";
import { phoneCircleBtn } from "./ComposerParts";
import { GalleryIcon, PaperclipIcon, PlusIcon, UsersIcon } from "./icons";
import { PressButton } from "./ui";

interface FileInputsProps {
  picker: RefObject<HTMLInputElement | null>;
  videoPicker: RefObject<HTMLInputElement | null>;
  videoOnly: boolean;
  canAttachVideo: boolean;
  addFiles: (files: File[]) => unknown;
  addVideoFiles: (files: File[]) => unknown;
}

export function ComposerFileInputs({ picker, videoPicker, videoOnly, canAttachVideo, addFiles, addVideoFiles }: FileInputsProps) {
  return (
    <>
      {(!videoOnly || canAttachVideo) && (
        <input ref={picker} type="file" accept={ACCEPT_ATTR} multiple hidden onChange={(e) => {
          void addFiles(Array.from(e.target.files ?? []));
          // Cleared so picking the same file again still fires onChange.
          e.target.value = "";
        }} />
      )}
      {canAttachVideo && (
        <input ref={videoPicker} type="file" accept={videoOnly ? `${VIDEO_ACCEPT_ATTR},${ACCEPT_ATTR}` : VIDEO_ACCEPT_ATTR} multiple hidden onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (videoOnly) routeMixedFiles(files, addFiles, addVideoFiles);
          else void addVideoFiles(files);
          e.target.value = "";
        }} />
      )}
    </>
  );
}

interface PhoneButtonsProps {
  plain: boolean;
  imageOnly: boolean;
  showCharacters: boolean;
  attachVideoOnly: boolean;
  locked: boolean;
  onOpenSheet: () => void;
  onFromChats: () => void;
  onCharacters: () => void;
  onAttachVideo: () => void;
}

// The round buttons left of the input on a phone; a provider with one job gets its own button instead of the "+" sheet.
export function PhoneLeadingButtons({ plain, imageOnly, showCharacters, attachVideoOnly, locked, onOpenSheet, onFromChats, onCharacters, onAttachVideo }: PhoneButtonsProps) {
  return (
    <>
      {!plain && (
        <PressButton type="button" aria-label="Add to message" aria-haspopup="dialog" disabled={locked} onClick={onOpenSheet} className={phoneCircleBtn}>
          <PlusIcon />
        </PressButton>
      )}
      {imageOnly && (
        <PressButton type="button" aria-label="Attach images" aria-haspopup="dialog" disabled={locked} onClick={onOpenSheet} className={phoneCircleBtn}>
          <PaperclipIcon />
        </PressButton>
      )}
      {imageOnly && showCharacters && (
        <PressButton type="button" aria-label="Characters" disabled={locked} onClick={onCharacters} className={phoneCircleBtn}>
          <UsersIcon />
        </PressButton>
      )}
      {attachVideoOnly && (
        <PressButton type="button" aria-label="Attach reference videos" disabled={locked} onClick={onAttachVideo} className={phoneCircleBtn}>
          <PaperclipIcon />
        </PressButton>
      )}
      {attachVideoOnly && (
        <PressButton type="button" aria-label="Attach from your chats" disabled={locked} onClick={onFromChats} className={phoneCircleBtn}>
          <GalleryIcon />
        </PressButton>
      )}
    </>
  );
}
