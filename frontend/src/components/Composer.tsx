import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type Ref,
} from "react";
import { type Edit } from "../lib/lists";
import { fitTextarea, hasFiles, handleComposerDrop, handleComposerKey, handleComposerPaste } from "../lib/composerKeys";
import { type Attachment } from "../lib/images";
import { DEFAULT_CLIP_LIMITS, type ReferenceClipLimits, type VideoAttachment } from "../lib/videoUploads";
import { useComposerAttachments } from "../hooks/useComposerAttachments";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useSpokenDraft } from "../hooks/useSpokenDraft";
import { composerPlaceholder, sendDisabledReason } from "../lib/composerPlaceholder";
import { withShot } from "../lib/shots";
import { trialBanner } from "../lib/trial";
import { ActiveCharacterChips, CharacterPickerSheet } from "./CharacterPicker";
import { AddSheet, ImageSourceSheet } from "./AddSheet";
import { AttachFromChatsModal } from "./AttachFromChatsModal";
import { ComposerHint, ComposerNotice, DropOverlay, PhoneChips, Thumbs, TrialBannerView, VideoThumbs } from "./ComposerParts";
import { ComposerFileInputs, PhoneLeadingButtons } from "./ComposerInputs";
import { ComposerTools } from "./ComposerTools";
import { ShotChips } from "./ShotChips";
import { SendButton } from "./SendButton";
import { useCharacterPicks } from "../store/characterPicks";
import { selectShot, useShotsStore } from "../store/shots";
import { streamKeyFor } from "../store/stream";
import type { Character, TrialStatus } from "../types";
import { VoiceButton } from "./VoiceButton";

const NO_IDS: string[] = [];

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
  chatId?: string | null;
  popoverPlacement?: "up" | "down";
  characters?: Character[];
  pinnedCharacterIds?: string[];
  onTogglePinCharacter?: (id: string) => void;
  onManageCharacters?: () => void;
  // The image provider takes reference photos, so a character's face and look are added to every new picture of them.
  locksFace?: boolean;
  onSend: (
    text: string,
    attachments: Attachment[],
    web: boolean,
    illustrate: boolean,
    video?: boolean,
    videoAttachments?: VideoAttachment[],
    characterIds?: string[],
  ) => void;
  onStop: () => void;
}

export function Composer({ ref, disabled, vision, providerName, canIllustrate = false, illustrationToggle, canVideo = false, canAttachVideo = false, videoLimits = DEFAULT_CLIP_LIMITS, videoToggle, managed = false, imageOnly = false, videoOnly = false, trial, locked = false, voice = false, modelSwitcher, chatKey, chatId = null, popoverPlacement = "up", characters = [], pinnedCharacterIds = [], onTogglePinCharacter, onManageCharacters, locksFace = false, onAddProvider, onSend, onStop }: Props) {
  const [value, setValue] = useState("");
  const [web, setWeb] = useState(false);
  const localToggle = useState(false);
  const [illustrate, setIllustrate] = illustrationToggle ?? localToggle;
  const localVideoToggle = useState(false);
  const [videoOn, setVideoOn] = videoToggle ?? localVideoToggle;
  const picksKey = streamKeyFor(chatId, chatKey);
  const pickedCharIds = useCharacterPicks((s) => s.picks[picksKey]) ?? NO_IDS;
  const selectedShot = useShotsStore((s) => s.selected);
  const [charSheet, setCharSheet] = useState(false);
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
  // Signing out unmounts the composer; the next account must not inherit the scene.
  useEffect(() => () => selectShot(null), []);

  // Fitting after every committed value covers typing, setText and the reset after send alike.
  useLayoutEffect(() => {
    const el = input.current;
    fitTextarea(el);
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
  const { attachments, videoAttachments, preparing, preparingVideos, notice, setNotice, addFiles, openChats, chatPicker, addVideoFiles, remove, removeVideo, clear } = useComposerAttachments({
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
    setDraft: writeDraft,
  });
  const showCharacters = !managed && !videoOnly && Boolean(onTogglePinCharacter && onManageCharacters);
  // A leftover "on" from a provider without an image model must not reach the server (it answers 422).
  const wantIllustrate = imageOnly || (canIllustrate && !managed && illustrate);
  const hasActiveCharacter = characters.some((c) => pinnedCharacterIds.includes(c.id) || pickedCharIds.includes(c.id));
  const showShots = showCharacters && !locked && wantIllustrate && hasActiveCharacter;
  // Only a shot whose chip is on screen may add its scene to a message.
  const activeShot = showShots ? selectedShot : null;
  const hasContent = (text: string) => text !== "" || activeShot !== null || (!imageOnly && !videoOnly && attachments.length > 0);
  const ready = canSend && !sendQueued && (speaking || hasContent(value.trim()));
  const inList = /^\s*([-*]|\d+\.) +\S/.test(value.slice(value.lastIndexOf("\n") + 1));
  function writeDraft(text: string) {
    // An unchanged value never re-renders, so a caret set for it would wait and misplace the next letter typed.
    if (text !== input.current?.value) {
      caret.current = text.length;
      setValue(text);
    }
    if (!phone) input.current?.focus(); // on a phone this would pop the keyboard open
  }

  function openPicker() {
    if (locked) return;
    if (canAttach) picker.current?.click();
    else setNotice(unsupported);
  }

  function openVideoPicker() {
    if (locked || !canAttachVideoNow) return;
    videoPicker.current?.click();
  }

  const fromSheet = (action: () => void) => () => {
    setSheet(false);
    action();
  };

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

  const togglePickChar = (id: string) => useCharacterPicks.getState().toggle(picksKey, id);

  function sendText(typed: string) {
    if (!hasContent(typed)) return;
    const text = withShot(typed, activeShot);
    const sending = attachments;
    const sendingVideos = videoAttachments;
    const sendingChars = pickedCharIds;
    setValue("");
    clear();
    const wantVideo = !plain && canVideo && videoOn;
    if (sendingChars.length > 0) onSend(text, sending, webOn, wantIllustrate, wantVideo, sendingVideos, sendingChars);
    else if (sendingVideos.length > 0) onSend(text, sending, webOn, wantIllustrate, wantVideo, sendingVideos);
    else if (wantVideo) onSend(text, sending, webOn, wantIllustrate, true);
    else onSend(text, sending, webOn, wantIllustrate);
  }

  function apply(edit: Edit | null) {
    if (!edit) return false;
    caret.current = edit.caret;
    setValue(edit.value);
    return true;
  }

  const placeholder = composerPlaceholder({ locked, imageOnly, videoOnly, webOn, images: attachments.length, videos: videoAttachments.length });

  const disabledReason = sendDisabledReason({ locked, ended, blocked, preparing: totalPreparing, sendQueued });

  const sendButton = (
    <div className="flex flex-none items-center gap-1">
      {voice && !locked && <VoiceButton phone={phone} recorder={recorder} />}
      <SendButton disabled={disabled} ready={ready} phone={phone} disabledReason={disabledReason} onStop={onStop} />
    </div>
  );

  return (
    <>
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
        onDrop={(e) => handleComposerDrop(e, locked, canAttachVideoNow, setDragging, addFiles, addVideoFiles)}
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
          {showCharacters && (
            <ActiveCharacterChips
              characters={characters}
              pinnedIds={pinnedCharacterIds}
              pickedIds={pickedCharIds}
              onUnpin={onTogglePinCharacter!}
              onUnpick={togglePickChar}
              locksFace={locksFace && wantIllustrate}
            />
          )}
          {showShots && <ShotChips draft={value} onDraft={writeDraft} />}
          <Thumbs attachments={attachments} preparing={preparing} onRemove={remove} />
          <VideoThumbs videos={videoAttachments} preparing={preparingVideos} onRemove={removeVideo} />
          <div className={phone ? "flex items-end gap-1" : undefined}>
            {phone && (
              <PhoneLeadingButtons plain={plain} imageOnly={imageOnly} showCharacters={showCharacters} attachVideoOnly={videoOnly && canAttachVideo} locked={locked}
                onOpenSheet={() => setSheet(true)} onFromChats={openChats} onCharacters={() => setCharSheet(true)} onAttachVideo={openVideoPicker} />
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
                onKeyDown={(e) => handleComposerKey(e, apply, submit)}
                onPaste={(e) => handleComposerPaste(e, canAttachVideoNow, addFiles, addVideoFiles)}
                placeholder={activeShot ? "Add a change, or just send" : placeholder}
                className={`max-h-[min(40vh,12rem)] resize-none bg-transparent text-[16px] text-text outline-none placeholder:text-muted disabled:cursor-not-allowed ${
                  phone ? "min-w-[6rem] flex-1 px-1 py-0.5 leading-[1.35]" : "block w-full px-2 py-1.5 text-[15px] leading-[1.5]"
                }`}
              />
            </div>
            {phone && sendButton}
          </div>
          {!phone && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <div className="relative flex flex-none items-center gap-1.5">
                {(!plain || imageOnly || (videoOnly && canAttachVideo)) && (
                  <ComposerTools web={web} onWeb={() => setWeb((on) => !on)} illustrate={illustrate} onIllustrate={() => setIllustrate(!illustrate)}
                    canIllustrate={canIllustrate} video={videoOn} onVideo={() => setVideoOn(!videoOn)} canVideo={canVideo}
                    canAttachVideo={canAttachVideoNow} videoLimits={videoLimits} vision={canAttach} imageOnly={imageOnly} videoOnly={videoOnly}
                    unsupported={unsupported} locked={locked} placement={popoverPlacement}
                    showCharacters={showCharacters} characters={characters} pinnedCharacterIds={pinnedCharacterIds} pickedCharacterIds={pickedCharIds}
                    onTogglePickCharacter={togglePickChar} onTogglePinCharacter={onTogglePinCharacter} onManageCharacters={onManageCharacters}
                    onAttach={openPicker} onFromChats={openChats} onAttachVideo={openVideoPicker} />
                )}
              </div>
              <div className="flex min-w-0 items-center justify-end gap-1.5">
                {modelSwitcher}
                {sendButton}
              </div>
            </div>
          )}
          <ComposerFileInputs picker={picker} videoPicker={videoPicker} videoOnly={videoOnly} canAttachVideo={canAttachVideo} addFiles={addFiles} addVideoFiles={addVideoFiles} />
        </div>
        {phone && imageOnly && (
          <ImageSourceSheet open={sheet} onClose={() => setSheet(false)} onAttach={fromSheet(openPicker)} onFromChats={fromSheet(openChats)} />
        )}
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
          canCharacters={showCharacters}
          activeCharactersCount={new Set([...pinnedCharacterIds, ...pickedCharIds]).size}
          onWeb={() => setWeb((on) => !on)}
          onIllustrate={() => setIllustrate(!illustrate)}
          onVideo={() => setVideoOn(!videoOn)}
          onAttach={fromSheet(openPicker)}
          onFromChats={fromSheet(openChats)}
          onAttachVideo={fromSheet(openVideoPicker)}
          onCharacters={fromSheet(() => setCharSheet(true))}
        />
        {showCharacters && (
          <CharacterPickerSheet
            open={phone && charSheet}
            onClose={() => setCharSheet(false)}
            characters={characters}
            pinnedIds={pinnedCharacterIds}
            pickedIds={pickedCharIds}
            onTogglePick={togglePickChar}
            onTogglePin={onTogglePinCharacter!}
            onManage={onManageCharacters!}
          />
        )}
        <ComposerHint webOn={webOn} inList={inList} canAttach={canAttach} canAttachVideoNow={canAttachVideoNow} />
      </form>
      {/* Outside the form: events bubble through portals, so a file dropped on the picker would be attached behind it. */}
      <AttachFromChatsModal {...chatPicker} chatId={chatId} />
    </>
  );
}
