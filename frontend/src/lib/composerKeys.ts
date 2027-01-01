import type { ClipboardEvent, DragEvent, KeyboardEvent } from "react";
import { continueList, shiftList, type Edit } from "./lists";
import { detectVideoMediaType } from "./videoUploads";

export const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

export function fitTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

export function handleComposerKey(
  e: KeyboardEvent<HTMLTextAreaElement>,
  apply: (edit: Edit | null) => boolean,
  submit: () => void,
) {
  // isComposing keeps IME users from sending mid-composition.
  if (e.nativeEvent.isComposing) return;
  const el = e.currentTarget;
  const collapsed = el.selectionStart === el.selectionEnd;
  if (e.key === "Tab" && collapsed && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (apply(shiftList(el.value, el.selectionStart, e.shiftKey))) e.preventDefault();
    return;
  }
  if (e.key !== "Enter" || e.shiftKey) return;
  // Ctrl/Cmd+Enter always sends, even from inside a list.
  const send = e.ctrlKey || e.metaKey;
  if (!send && collapsed && apply(continueList(el.value, el.selectionStart))) {
    e.preventDefault();
    return;
  }
  e.preventDefault();
  submit();
}

export function routeMixedFiles(files: File[], addFiles: (f: File[]) => unknown, addVideoFiles: (f: File[]) => unknown) {
  const videos = files.filter((f) => detectVideoMediaType(f) !== null);
  const others = files.filter((f) => detectVideoMediaType(f) === null);
  if (videos.length > 0) void addVideoFiles(videos);
  if (others.length > 0) void addFiles(others);
}

export function handleComposerPaste(
  e: ClipboardEvent,
  canAttachVideoNow: boolean,
  addFiles: (f: File[]) => unknown,
  addVideoFiles: (f: File[]) => unknown,
) {
  const files = Array.from(e.clipboardData.files);
  const images = files.filter((f) => f.type.startsWith("image/"));
  const videos = canAttachVideoNow ? files.filter((f) => detectVideoMediaType(f) !== null) : [];
  if (images.length === 0 && videos.length === 0) return; // plain text paste proceeds as usual
  e.preventDefault();
  if (images.length > 0) void addFiles(images);
  if (videos.length > 0) void addVideoFiles(videos);
}

export function handleComposerDrop(
  e: DragEvent,
  locked: boolean,
  canAttachVideoNow: boolean,
  setDragging: (v: boolean) => void,
  addFiles: (f: File[]) => unknown,
  addVideoFiles: (f: File[]) => unknown,
) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  setDragging(false);
  if (locked) return;
  const files = Array.from(e.dataTransfer.files);
  if (canAttachVideoNow) routeMixedFiles(files, addFiles, addVideoFiles);
  else void addFiles(files);
}
