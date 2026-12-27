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
import { detectVideoMediaType, prepareVideo, rejectVideoReason, VIDEO_ACCEPT_ATTR, type VideoAttachment } from "../lib/videoUploads";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { trialBanner } from "../lib/trial";
import { PaperclipIcon, PlusIcon } from "./icons";
import { AddSheet, ComposerHint, ComposerNotice, DropOverlay, PhoneChips, phoneCircleBtn, SendButton, Thumbs, TrialBannerView, VideoThumbs } from "./ComposerParts";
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
  canAttachVideo?: boolean;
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


function revokeUrl(url: string) {
  if (url && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
}

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

export function Composer({ ref, disabled, vision, providerName, canIllustrate = false, illustrationToggle, canVideo = false, canAttachVideo = false, videoToggle, managed = false, imageOnly = false, videoOnly = false, trial, locked = false, onAddProvider, onSend, onStop }: Props) {
  const [value, setValue] = useState("");
  const [web, setWeb] = useState(false);
  const localToggle = useState(false);
  const [illustrate, setIllustrate] = illustrationToggle ?? localToggle;
  const localVideoToggle = useState(false);
  const [videoOn, setVideoOn] = videoToggle ?? localVideoToggle;
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [videoAttachments, setVideoAttachments] = useState<VideoAttachment[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [preparingVideos, setPreparingVideos] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const phone = useMediaQuery("(max-width: 720px)");
  const input = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const videoPicker = useRef<HTMLInputElement>(null);
  // Mirrors state so addFiles/addVideoFiles can count items added earlier in the same batch.
  const count = useRef(0);
  const videoCount = useRef(0);
  const mounted = useRef(true);
  const latest = useRef<Attachment[]>([]);
  const latestVideos = useRef<VideoAttachment[]>([]);

  latest.current = attachments;
  latestVideos.current = videoAttachments;
  count.current = attachments.length + preparing;
  videoCount.current = videoAttachments.length + preparingVideos;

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
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latest.current.forEach((a) => revokeUrl(a.preview));
      latestVideos.current.forEach((v) => revokeUrl(v.preview));
    };
  }, []);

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
  const blockedImages = !canAttach && attachments.length > 0;
  const blockedVideos = !canAttachVideoNow && videoAttachments.length > 0;
  // Attachments left behind by a provider switch or toggling Video off can't be sent.
  const blocked = blockedImages || blockedVideos;
  const totalPreparing = preparing + preparingVideos;
  const banner = managed ? trialBanner(trial) : null;
  // Sending would only bounce off a 402, so the button says no before the request does.
  const ended = banner?.kind === "ended";
  const webOn = web && !plain;
  const ready = (value.trim() !== "" || (!imageOnly && !videoOnly && attachments.length > 0)) && !disabled && !locked && !blocked && !ended && totalPreparing === 0;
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

  function openVideoPicker() {
    if (locked || !canAttachVideoNow) return;
    videoPicker.current?.click();
  }

  async function queueFiles<T extends { preview: string }>(
    files: File[],
    allowed: boolean,
    deniedMessage: string,
    counter: { current: number },
    reject: (file: File, current: number) => string | null,
    prepare: (file: File) => Promise<T>,
    setPrep: (fn: (n: number) => number) => void,
    append: (item: T) => void,
  ) {
    if (files.length === 0 || locked) return;
    if (!allowed) {
      setNotice(deniedMessage);
      return;
    }
    setNotice(null);
    for (const file of files) {
      const reason = reject(file, counter.current);
      if (reason) {
        setNotice(reason);
        continue;
      }
      counter.current += 1;
      setPrep((n) => n + 1);
      try {
        const prepared = await prepare(file);
        if (!mounted.current) {
          revokeUrl(prepared.preview);
          return;
        }
        append(prepared);
      } catch (err) {
        counter.current -= 1;
        setNotice((err as Error).message);
      } finally {
        setPrep((n) => n - 1);
      }
    }
  }

  const addFiles = (files: File[]) =>
    queueFiles(files, canAttach, unsupported, count, rejectReason, prepareImage, setPreparing, (item) =>
      setAttachments((list) => [...list, item]),
    );

  const addVideoFiles = (files: File[]) =>
    queueFiles(
      files,
      canAttachVideoNow,
      canAttachVideo ? "Turn on Video first to attach reference videos." : `${providerName ?? "This provider"} doesn't support reference videos.`,
      videoCount,
      rejectVideoReason,
      prepareVideo,
      setPreparingVideos,
      (item) => setVideoAttachments((list) => [...list, item]),
    );

  function remove(id: string) {
    const gone = attachments.find((a) => a.id === id);
    if (gone) revokeUrl(gone.preview);
    setAttachments((list) => list.filter((a) => a.id !== id));
    setNotice(null);
  }

  function removeVideo(id: string) {
    const gone = videoAttachments.find((v) => v.id === id);
    if (gone) revokeUrl(gone.preview);
    setVideoAttachments((list) => list.filter((v) => v.id !== id));
    setNotice(null);
  }

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = value.trim();
    if ((!text && (imageOnly || videoOnly || attachments.length === 0)) || disabled || locked || blocked || ended || totalPreparing > 0) return;
    const sending = attachments;
    const sendingVideos = videoAttachments;
    setValue("");
    setAttachments([]);
    setVideoAttachments([]);
    setNotice(null);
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

  const placeholder = locked
    ? "Add a provider to start chatting"
    : imageOnly
      ? attachments.length > 1
        ? "Describe what to make with these reference images…"
        : attachments.length === 1
          ? "Describe what to make with this reference image…"
          : "Describe the picture you want…"
      : videoOnly && (attachments.length > 0 || videoAttachments.length > 0)
        ? attachments.length > 0 && videoAttachments.length > 0
          ? "Describe the video to generate from these references…"
          : videoAttachments.length > 1
            ? "Describe how to use these reference videos…"
            : videoAttachments.length === 1
              ? "Describe how to use this reference video…"
              : attachments.length > 1
                ? "Describe the video to generate from these reference images…"
                : "Describe how to animate or use this image…"
        : videoAttachments.length > 1
          ? "Describe how to use these reference videos…"
          : videoAttachments.length === 1
            ? "Describe how to use this reference video…"
            : videoOnly
              ? "Describe the video you want…"
              : attachments.length > 0
                ? "Ask something about the image…"
                : webOn
                  ? "Ask anything — Lumio will search the web first…"
                  : "Write a message…";

  const sendButton = <SendButton disabled={disabled} ready={ready} phone={phone} onStop={onStop} />;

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
            : "rounded-2xl p-2 transition-[border-color,box-shadow] duration-200"
        } ${dragging ? "border-accent ring-2 ring-accent/40" : webOn ? "border-accent/50" : "border-border"}`}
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
                phone ? "min-w-[6rem] flex-1 px-1 py-0.5 leading-[1.35]" : "block w-full px-2.5 py-2 text-[length:inherit]"
              }`}
            />
          </div>
          {phone && sendButton}
        </div>
        {!phone && (
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="relative flex min-w-0 items-center gap-1">
              {(!plain || imageOnly || (videoOnly && canAttachVideo)) && (
                <ComposerTools web={web} onWeb={() => setWeb((on) => !on)} illustrate={illustrate} onIllustrate={() => setIllustrate(!illustrate)}
                  canIllustrate={canIllustrate} video={videoOn} onVideo={() => setVideoOn(!videoOn)} canVideo={canVideo}
                  canAttachVideo={canAttachVideoNow} vision={canAttach} imageOnly={imageOnly} videoOnly={videoOnly}
                  unsupported={unsupported} locked={locked} onAttach={openPicker} onAttachVideo={openVideoPicker} />
              )}
            </div>
            {sendButton}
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
