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
  type ReactNode,
  type Ref,
} from "react";
import { continueList, shiftList, type Edit } from "../lib/lists";
import { ACCEPT_ATTR, type Attachment } from "../lib/images";
import { DEFAULT_CLIP_LIMITS, detectVideoMediaType, VIDEO_ACCEPT_ATTR, type ReferenceClipLimits, type VideoAttachment } from "../lib/videoUploads";
import { useComposerAttachments } from "../hooks/useComposerAttachments";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useSpokenDraft } from "../hooks/useSpokenDraft";
import { composerPlaceholder } from "../lib/composerPlaceholder";
import { trialBanner } from "../lib/trial";
import { PaperclipIcon, PlusIcon } from "./icons";
import { AddSheet, ComposerHint, ComposerNotice, DropOverlay, PhoneChips, phoneCircleBtn, Thumbs, TrialBannerView, VideoThumbs } from "./ComposerParts";
import { ComposerTools } from "./ComposerTools";
import { SendButton } from "./SendButton";
import type { TrialStatus } from "../types";
import { PressButton } from "./ui";
import { VoiceButton } from "./VoiceButton";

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
  canAttachVideo?: boolean;
  // How long reference clips may be; it differs per video provider.
  videoLimits?: ReferenceClipLimits;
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
  // Whether a saved OpenAI key can turn speech into text; the microphone only exists then.
  voice?: boolean;
  // Unified provider & model picker placed next to Mic/Send on desktop and above the pill on phones.
  modelSwitcher?: ReactNode;
  chatKey?: string;
  onSend: (
    text: string,
    attachments: Attachment[],
    web: boolean,
    illustrate: boolean,
    video?: boolean,
    videoAttachments?: VideoAttachment[],
  ) => void;
  onStop: () => void;
}

function fit(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

export function Composer({ ref, disabled, vision, providerName, canIllustrate = false, illustrationToggle, canVideo = false, canAttachVideo = false, videoLimits = DEFAULT_CLIP_LIMITS, videoToggle, managed = false, imageOnly = false, videoOnly = false, trial, locked = false, voice = false, modelSwitcher, chatKey, onAddProvider, onSend, onStop }: Props) {
  const [value, setValue] = useState("");
  const [web, setWeb] = useState(false);
  const localToggle = useState(false);
  const [illustrate, setIllustrate] = illustrationToggle ?? localToggle;
  const localVideoToggle = useState(false);
  const [videoOn, setVideoOn] = videoToggle ?? localVideoToggle;
  const [dragging, setDragging] = useState(false);
  const [sheet, setSheet] = useState(false);
  const phone = useMediaQuery("(max-width: 720px)");
  const input = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const videoPicker = useRef<HTMLInputElement>(null);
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
  const canAttach = vision || imageOnly || (videoOnly && canAttachVideo);
  const canAttachVideoNow = canAttachVideo && (videoOnly || (!plain && canVideo && videoOn));
  const unsupported = managed
    ? "Images are not part of the free trial. Add your own provider to use them."
    : videoOnly
    ? `${providerName ?? "This provider"} creates videos from text only, so images can't be attached.`
    : `${providerName ?? "This provider"} can't read images. Switch to a vision-capable provider, or turn on "Can read images" for it in Providers.`;
  const { attachments, videoAttachments, preparing, preparingVideos, notice, setNotice, addFiles, addVideoFiles, remove, removeVideo, clear } = useComposerAttachments({
    locked,
    canAttach,
    canAttachVideoNow,
    unsupported,
    unsupportedVideo: canAttachVideo ? "Turn on Video first to attach reference videos." : `${providerName ?? "This provider"} doesn't support reference videos.`,
    videoLimits,
  });
  const blockedImages = !canAttach && attachments.length > 0;
  const blockedVideos = !canAttachVideoNow && videoAttachments.length > 0;
  // Attachments left behind by a provider switch or toggling Video off can't be sent.
  const blocked = blockedImages || blockedVideos;
  const totalPreparing = preparing + preparingVideos;
  const banner = managed ? trialBanner(trial) : null;
  // Sending would only bounce off a 402, so the button says no before the request does.
  const ended = banner?.kind === "ended";
  const webOn = web && !plain;
  const canSend = !disabled && !locked && !blocked && !ended && totalPreparing === 0;
  const { recorder, speaking, sendQueued, finishAndSend } = useSpokenDraft({
    chatKey, canSend, send: sendText, onNotice: setNotice,
    readDraft: () => input.current?.value ?? "",
    setDraft: (text) => {
      caret.current = text.length;
      setValue(text);
      if (!phone) input.current?.focus(); // on a phone this would pop the keyboard open
    },
  });
  const hasContent = (text: string) => text !== "" || (!imageOnly && !videoOnly && attachments.length > 0);
  const ready = canSend && !sendQueued && (speaking || hasContent(value.trim()));
  const inList = /^\s*([-*]|\d+\.) +\S/.test(value.slice(value.lastIndexOf("\n") + 1));
  function openPicker() {
    if (locked) return;
    if (canAttach) picker.current?.click();
    else setNotice(unsupported);
  }

  function openVideoPicker() {
    if (locked || !canAttachVideoNow) return;
    videoPicker.current?.click();
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!canSend) return;
    if (speaking) {
      finishAndSend();
      return;
    }
    // Still waiting for the microphone: nothing was said yet, so only the draft goes out.
    recorder.cancel();
    sendText(value.trim());
  }

  function sendText(text: string) {
    if (!hasContent(text)) return;
    const sending = attachments;
    const sendingVideos = videoAttachments;
    setValue("");
    clear();
    // A leftover "on" from a provider without an image model must not reach the server (it answers 422).
    const wantIllustrate = imageOnly || (canIllustrate && !managed && illustrate);
    const wantVideo = !plain && canVideo && videoOn;
    if (sendingVideos.length > 0) onSend(text, sending, webOn, wantIllustrate, wantVideo, sendingVideos);
    else if (wantVideo) onSend(text, sending, webOn, wantIllustrate, true);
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
    const files = Array.from(e.clipboardData.files);
    const images = files.filter((f) => f.type.startsWith("image/"));
    const videos = canAttachVideoNow ? files.filter((f) => detectVideoMediaType(f) !== null) : [];
    if (images.length === 0 && videos.length === 0) return; // plain text paste proceeds as usual
    e.preventDefault();
    if (images.length > 0) void addFiles(images);
    if (videos.length > 0) void addVideoFiles(videos);
  }

  function routeMixedFiles(files: File[]) {
    const videos = files.filter((f) => detectVideoMediaType(f) !== null);
    const others = files.filter((f) => detectVideoMediaType(f) === null);
    if (videos.length > 0) void addVideoFiles(videos);
    if (others.length > 0) void addFiles(others);
  }

  function onDrop(e: DragEvent) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragging(false);
    if (locked) return;
    const files = Array.from(e.dataTransfer.files);
    if (canAttachVideoNow) {
      routeMixedFiles(files);
      return;
    }
    void addFiles(files);
  }

  const placeholder = composerPlaceholder({ locked, imageOnly, videoOnly, webOn, images: attachments.length, videos: videoAttachments.length });

  const sendButton = (
    <div className="flex flex-none items-center gap-1">
      {voice && !locked && <VoiceButton phone={phone} recorder={recorder} />}
      <SendButton disabled={disabled} ready={ready} phone={phone} onStop={onStop} />
    </div>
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
      {banner?.kind === "ended" && <TrialBannerView banner={banner} onAddProvider={onAddProvider} />}
      {((banner && banner.kind !== "ended") || (phone && modelSwitcher)) && (
        <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">{banner && banner.kind !== "ended" && <TrialBannerView banner={banner} onAddProvider={onAddProvider} />}</div>
          {phone && modelSwitcher && <div className="min-w-0">{modelSwitcher}</div>}
        </div>
      )}
      <ComposerNotice
        notice={notice}
        blockedImages={blockedImages}
        blockedVideos={blockedVideos}
        canAttachVideo={canAttachVideo}
        providerName={providerName}
      />
      <div
        className={`relative border bg-surface shadow-soft focus-within:border-accent/60 focus-within:shadow-lift ${
          phone
            ? "min-h-[52px] rounded-[26px] p-1.5" // no border/shadow transition here: it repaints every frame while the keyboard opens
            : "rounded-[24px] px-3 py-2.5 transition-[border-color,box-shadow] duration-200"
        } ${dragging ? "border-accent ring-2 ring-accent/40" : webOn ? "border-accent/50" : "border-border/90"}`}
      >
        {dragging && <DropOverlay canAttach={canAttach} canAttachVideoNow={canAttachVideoNow} managed={managed} providerName={providerName} />}
        <Thumbs attachments={attachments} preparing={preparing} onRemove={remove} />
        <VideoThumbs videos={videoAttachments} preparing={preparingVideos} onRemove={removeVideo} />
        <div className={phone ? "flex items-end gap-1" : undefined}>
          {phone && !plain && (
            <PressButton type="button" aria-label="Add to message" aria-haspopup="dialog" disabled={locked} onClick={() => setSheet(true)} className={phoneCircleBtn}>
              <PlusIcon />
            </PressButton>
          )}
          {phone && imageOnly && (
            <PressButton type="button" aria-label="Attach images" disabled={locked} onClick={openPicker} className={phoneCircleBtn}>
              <PaperclipIcon />
            </PressButton>
          )}
          {phone && videoOnly && canAttachVideo && (
            <PressButton type="button" aria-label="Attach reference videos" disabled={locked} onClick={openVideoPicker} className={phoneCircleBtn}>
              <PaperclipIcon />
            </PressButton>
          )}
          <div className={phone ? "flex min-w-0 flex-1 flex-wrap items-center gap-1.5 px-1 py-[7px]" : undefined}>
            {phone && (
              <PhoneChips
                webOn={webOn}
                illustrateOn={!plain && canIllustrate && illustrate}
                videoOn={!plain && canVideo && videoOn}
                onWebOff={() => setWeb(false)}
                onIllustrateOff={() => setIllustrate(false)}
                onVideoOff={() => setVideoOn(false)}
              />
            )}
            <textarea
              ref={input}
              rows={1}
              autoFocus
              aria-label="Message"
              disabled={locked}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              placeholder={placeholder}
              className={`max-h-[min(40vh,12rem)] resize-none bg-transparent text-[16px] text-text outline-none placeholder:text-muted disabled:cursor-not-allowed ${
                phone ? "min-w-[6rem] flex-1 px-1 py-0.5 leading-[1.35]" : "block w-full px-2 py-1.5 text-[15px] leading-[1.5]"
              }`}
            />
          </div>
          {phone && sendButton}
        </div>
        {!phone && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="relative flex min-w-0 items-center gap-1.5">
              {(!plain || imageOnly || (videoOnly && canAttachVideo)) && (
                <ComposerTools web={web} onWeb={() => setWeb((on) => !on)} illustrate={illustrate} onIllustrate={() => setIllustrate(!illustrate)}
                  canIllustrate={canIllustrate} video={videoOn} onVideo={() => setVideoOn(!videoOn)} canVideo={canVideo}
                  canAttachVideo={canAttachVideoNow} videoLimits={videoLimits} vision={canAttach} imageOnly={imageOnly} videoOnly={videoOnly}
                  unsupported={unsupported} locked={locked} onAttach={openPicker} onAttachVideo={openVideoPicker} />
              )}
            </div>
            <div className="flex min-w-0 flex-none items-center gap-1.5">
              {modelSwitcher}
              {sendButton}
            </div>
          </div>
        )}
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
            if (videoOnly) routeMixedFiles(files);
            else void addVideoFiles(files);
            e.target.value = "";
          }} />
        )}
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
        canAttachVideo={canAttachVideoNow}
        videoLimits={videoLimits}
        onWeb={() => setWeb((on) => !on)}
        onIllustrate={() => setIllustrate(!illustrate)}
        onVideo={() => setVideoOn(!videoOn)}
        onAttach={() => {
          setSheet(false);
          openPicker();
        }}
        onAttachVideo={() => {
          setSheet(false);
          openVideoPicker();
        }}
      />
      <ComposerHint webOn={webOn} inList={inList} canAttach={canAttach} canAttachVideoNow={canAttachVideoNow} />
    </form>
  );
}
