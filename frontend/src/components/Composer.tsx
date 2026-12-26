import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { continueList, shiftList, type Edit } from "../lib/lists";
import { ACCEPT_ATTR, prepareImage, rejectReason, type Attachment } from "../lib/images";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { trialBanner } from "../lib/trial";
import { CloseIcon, PaperclipIcon, PlusIcon, SendIcon, StopIcon } from "./icons";
import { AddSheet, chip, Thumbs, TrialBannerView } from "./ComposerParts";
import { ComposerTools } from "./ComposerTools";
import type { TrialStatus } from "../types";
import { PressButton } from "./ui";

export interface ComposerHandle {
  focus: () => void;
  setText: (text: string) => void;
  enableWeb: () => void;
  // Opens the image picker, or shows the unsupported notice when the provider can't read images.
  openPicker: () => void;
}

interface Props {
  ref?: Ref<ComposerHandle>;
  disabled: boolean;
  // Whether the active provider reads images; `providerName` is only used to explain why not.
  vision: boolean;
  providerName: string | null;
  // Whether the active provider has an image model; the Illustrate toggle only exists then.
  canIllustrate?: boolean;
  illustrationToggle?: [boolean, (on: boolean) => void];
  canVideo?: boolean;
  videoToggle?: [boolean, (on: boolean) => void];
  // The active provider is the free trial's: no images, web search or illustrations, and the count shows above the card.
  managed?: boolean;
  imageOnly?: boolean;
  videoOnly?: boolean;
  trial?: TrialStatus;
  // Opens Providers; offered when the trial has ended.
  onAddProvider?: () => void;
  // No provider to send to (the first-run onboarding is showing): nothing can be typed, attached or sent.
  locked?: boolean;
  onSend: (text: string, attachments: Attachment[], web: boolean, illustrate: boolean, video?: boolean) => void;
  onStop: () => void;
}

function fit(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}


const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

export function Composer({ ref, disabled, vision, providerName, canIllustrate = false, illustrationToggle, canVideo = false, videoToggle, managed = false, imageOnly = false, videoOnly = false, trial, locked = false, onAddProvider, onSend, onStop }: Props) {
  const [value, setValue] = useState("");
  const [web, setWeb] = useState(false);
  const localToggle = useState(false);
  const [illustrate, setIllustrate] = illustrationToggle ?? localToggle;
  const localVideoToggle = useState(false);
  const [videoOn, setVideoOn] = videoToggle ?? localVideoToggle;
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const phone = useMediaQuery("(max-width: 720px)");
  const input = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Mirrors state so addFiles can count images added earlier in the same batch.
  const count = useRef(0);
  const latest = useRef<Attachment[]>([]);

  latest.current = attachments;
  count.current = attachments.length + preparing;

  useEffect(() => {
    input.current?.focus();
  }, [disabled]);

  // Fitting after every committed value covers typing, setText and the reset after send alike.
  useLayoutEffect(() => {
    const el = input.current;
    fit(el);
    if (el && caret.current !== null) el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  // Thumbnails still waiting in the composer are ours to free; sent ones belong to the stream store.
  useEffect(() => () => latest.current.forEach((a) => URL.revokeObjectURL(a.preview)), []);

  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    setText: (text) => {
      if (locked) return;
      caret.current = text.length;
      setValue(text);
      input.current?.focus();
    },
    enableWeb: () => setWeb(!plain && !locked),
    openPicker,
  }));

  const plain = managed || imageOnly || videoOnly;
  const canAttach = vision || imageOnly;
  // Images picked on a vision model and then left behind by a provider switch can't be sent.
  const blocked = !canAttach && attachments.length > 0;
  const banner = managed ? trialBanner(trial) : null;
  // Sending would only bounce off a 402, so the button says no before the request does.
  const ended = banner?.kind === "ended";
  const webOn = web && !plain;
  const ready = (value.trim() !== "" || (!imageOnly && attachments.length > 0)) && !disabled && !locked && !blocked && !ended && preparing === 0;
  const inList = /^\s*([-*]|\d+\.) +\S/.test(value.slice(value.lastIndexOf("\n") + 1));
  const unsupported = managed
    ? "Images are not part of the free trial. Add your own provider to use them."
    : videoOnly
    ? `${providerName ?? "This provider"} creates videos from text only, so images can't be attached.`
    : `${providerName ?? "This provider"} can't read images. Switch to a vision-capable provider, or turn on "Can read images" for it in Providers.`;

  function openPicker() {
    if (locked) return;
    if (canAttach) picker.current?.click();
    else setNotice(unsupported);
  }

  async function addFiles(files: File[]) {
    if (files.length === 0 || locked) return;
    if (!canAttach) {
      setNotice(unsupported);
      return;
    }
    setNotice(null);
    for (const file of files) {
      const reason = rejectReason(file, count.current);
      if (reason) {
        setNotice(reason);
        continue;
      }
      count.current += 1;
      setPreparing((n) => n + 1);
      try {
        const attachment = await prepareImage(file);
        setAttachments((list) => [...list, attachment]);
      } catch (err) {
        count.current -= 1;
        setNotice((err as Error).message);
      } finally {
        setPreparing((n) => n - 1);
      }
    }
  }

  function remove(id: string) {
    const gone = attachments.find((a) => a.id === id);
    if (gone) URL.revokeObjectURL(gone.preview);
    setAttachments((list) => list.filter((a) => a.id !== id));
    setNotice(null);
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = value.trim();
    if ((!text && (imageOnly || attachments.length === 0)) || disabled || locked || blocked || ended || preparing > 0) return;
    const sending = attachments;
    setValue("");
    setAttachments([]);
    setNotice(null);
    // A leftover "on" from a provider without an image model must not reach the server (it answers 422).
    const wantIllustrate = imageOnly || (canIllustrate && !managed && illustrate);
    const wantVideo = !plain && canVideo && videoOn;
    if (wantVideo) onSend(text, sending, webOn, wantIllustrate, true);
    else onSend(text, sending, webOn, wantIllustrate);
  }

  function apply(e: KeyboardEvent<HTMLTextAreaElement>, edit: Edit | null) {
    if (!edit) return false;
    e.preventDefault();
    caret.current = edit.caret;
    setValue(edit.value);
    return true;
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing keeps IME users from sending mid-composition.
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const collapsed = el.selectionStart === el.selectionEnd;
    if (e.key === "Tab" && collapsed && !e.ctrlKey && !e.metaKey && !e.altKey) {
      apply(e, shiftList(el.value, el.selectionStart, e.shiftKey));
      return;
    }
    if (e.key !== "Enter" || e.shiftKey) return;
    // Ctrl/Cmd+Enter always sends, even from inside a list.
    const send = e.ctrlKey || e.metaKey;
    if (!send && collapsed && apply(e, continueList(el.value, el.selectionStart))) return;
    e.preventDefault();
    submit();
  }

  function onPaste(e: ClipboardEvent) {
    const images = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/"));
    if (images.length === 0) return; // plain text paste proceeds as usual
    e.preventDefault();
    void addFiles(images);
  }

  function onDrop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragging(false);
    if (locked) return;
    void addFiles(Array.from(e.dataTransfer.files));
  }

  const sendClass = "grid flex-none place-items-center text-on-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  const size = phone ? "size-10 rounded-full" : "size-9 rounded-xl";
  const sendButton = disabled ? (
    <PressButton type="button" aria-label="Stop" onClick={onStop} className={`${sendClass} ${size} bg-warn-bar shadow-soft`}>
      <StopIcon />
    </PressButton>
  ) : (
    <PressButton
      type="submit"
      aria-label="Send"
      disabled={!ready}
      className={`${sendClass} ${size} transition-[background-color,opacity] duration-200 motion-reduce:transition-none ${ready ? "bg-accent shadow-soft" : "bg-muted opacity-40"}`}
    >
      <SendIcon />
    </PressButton>
  );

  return (
    <form
      onSubmit={submit}
      onDragOver={(e) => {
        if (!hasFiles(e) || locked) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
      className="mx-auto w-full max-w-[760px] px-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] [:root[data-keyboard=open]_&]:pb-2 pt-2 min-[721px]:px-5 min-[721px]:pt-3"
    >
      {banner && <TrialBannerView banner={banner} onAddProvider={onAddProvider} />}
      {(notice || blocked) && (
        <p role="status" className="mb-2 rounded-xl bg-warn-bg px-3 py-2 text-[13px] text-warn-bar">
          {blocked
            ? `${providerName ?? "This provider"} can't read images. Remove them below or switch to a vision-capable provider.`
            : notice}
        </p>
      )}
      <div
        className={`relative border bg-surface shadow-soft focus-within:border-accent/60 focus-within:shadow-lift ${
          phone
            ? "min-h-[52px] rounded-[26px] p-1.5" // no border/shadow transition here: it repaints every frame while the keyboard opens
            : "rounded-2xl p-2 transition-[border-color,box-shadow] duration-200"
        } ${dragging ? "border-accent ring-2 ring-accent/40" : webOn ? "border-accent/50" : "border-border"}`}
      >
        {dragging && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[inherit] bg-surface/90 text-[14px] font-medium text-accent"
          >
            {canAttach ? "Drop images to attach" : managed ? "Images are not part of the free trial" : `${providerName ?? "This provider"} can't read images`}
          </div>
        )}
        <Thumbs attachments={attachments} preparing={preparing} onRemove={remove} />
        <div className={phone ? "flex items-end gap-1" : undefined}>
          {phone && !plain && (
            <PressButton
              type="button"
              aria-label="Add to message"
              aria-haspopup="dialog"
              disabled={locked}
              onClick={() => setSheet(true)}
              className="grid size-10 flex-none place-items-center rounded-full text-muted hover:bg-bg hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <PlusIcon />
            </PressButton>
          )}
          {phone && imageOnly && (
            <PressButton
              type="button"
              aria-label="Attach images"
              disabled={locked}
              onClick={openPicker}
              className="grid size-10 flex-none place-items-center rounded-full text-muted hover:bg-bg hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <PaperclipIcon />
            </PressButton>
          )}
          <div className={phone ? "flex min-w-0 flex-1 flex-wrap items-center gap-1.5 px-1 py-[7px]" : undefined}>
            {phone && webOn && (
              <button type="button" aria-label="Turn off web search" onClick={() => setWeb(false)} className={chip}>
                Web on <CloseIcon width={12} height={12} />
              </button>
            )}
            {phone && !plain && canIllustrate && illustrate && (
              <button type="button" aria-label="Turn off illustrate" onClick={() => setIllustrate(false)} className={chip}>
                Illustrate on <CloseIcon width={12} height={12} />
              </button>
            )}
            {phone && !plain && canVideo && videoOn && (
              <button type="button" aria-label="Turn off video" onClick={() => setVideoOn(false)} className={chip}>
                Video on <CloseIcon width={12} height={12} />
              </button>
            )}
            <textarea
              ref={input}
              rows={1}
              autoFocus
              aria-label="Message"
              disabled={locked}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
              }}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              placeholder={
                locked
                  ? "Add a provider to start chatting"
                  : imageOnly
                  ? attachments.length > 1
                    ? "Describe what to make with these reference images…"
                    : attachments.length === 1
                      ? "Describe what to make with this reference image…"
                      : "Describe the picture you want…"
                  : videoOnly
                  ? "Describe the video you want…"
                  : attachments.length > 0
                  ? "Ask something about the image…"
                  : webOn
                    ? "Ask anything — Lumio will search the web first…"
                    : "Write a message…"
              }
              className={`max-h-[min(40vh,12rem)] resize-none bg-transparent text-[16px] text-text outline-none placeholder:text-muted disabled:cursor-not-allowed ${
                phone ? "min-w-[6rem] flex-1 px-1 py-0.5 leading-[1.35]" : "block w-full px-2.5 py-2 text-[length:inherit]"
              }`}
            />
          </div>
          {phone && sendButton}
        </div>
        {!phone && (
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="relative flex min-w-0 items-center gap-1">
              {(!plain || imageOnly) && (
                <ComposerTools web={web} onWeb={() => setWeb((on) => !on)} illustrate={illustrate} onIllustrate={() => setIllustrate(!illustrate)}
                  canIllustrate={canIllustrate} video={videoOn} onVideo={() => setVideoOn(!videoOn)} canVideo={canVideo}
                  vision={canAttach} imageOnly={imageOnly} unsupported={unsupported} locked={locked} onAttach={openPicker} />
              )}
            </div>
            {sendButton}
          </div>
        )}
        <input
          ref={picker}
          type="file"
          accept={ACCEPT_ATTR}
          multiple
          hidden
          onChange={(e) => {
            void addFiles(Array.from(e.target.files ?? []));
            // Cleared so picking the same file again still fires onChange.
            e.target.value = "";
          }}
        />
      </div>
      <AddSheet
        open={phone && !plain && sheet}
        onClose={() => setSheet(false)}
        vision={vision}
        providerName={providerName}
        unsupported={unsupported}
        web={web}
        illustrate={illustrate}
        canIllustrate={canIllustrate}
        video={videoOn}
        canVideo={canVideo}
        onWeb={() => setWeb((on) => !on)}
        onIllustrate={() => setIllustrate(!illustrate)}
        onVideo={() => setVideoOn(!videoOn)}
        onAttach={() => {
          setSheet(false);
          openPicker();
        }}
      />
      <p className={`mt-2 text-center text-xs [@media(pointer:coarse)]:hidden ${webOn ? "text-accent" : "text-muted"}`}>
        {webOn
          ? "Web search on · your message is sent to Tavily"
          : inList
            ? "Enter adds an item · Enter on an empty item ends the list · Ctrl+Enter sends"
            : `Enter sends · Shift+Enter for a new line${canAttach ? " · Paste or drop images" : ""}`}
      </p>
    </form>
  );
}
