import type { ReactNode } from "react";
import { MAX_IMAGES, type Attachment } from "../lib/images";
import { clipLimitsLabel, DEFAULT_CLIP_LIMITS, type ReferenceClipLimits, type VideoAttachment } from "../lib/videoUploads";
import { bannerText, trialBanner, TRIAL_ENDED } from "../lib/trial";
import { CloseIcon, GlobeIcon, PaperclipIcon, BrushIcon, SendIcon, StopIcon, VideoIcon } from "./icons";
import { BottomSheet, Button, PressButton } from "./ui";

export const toolBase =
  "flex h-8 flex-none items-center justify-center rounded-lg border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
export const toolOn = "border-accent/50 bg-accent/15 text-accent";
export const toolOff = "border-transparent text-muted hover:bg-bg hover:text-text";

// Positioned against the (relative) toolbar rather than its own button, so every tip starts at the
// card's left edge and stays inside a 400px viewport however wide the toggles above have grown.
// has-[:focus-visible], not focus-within: a mouse click leaves focus on the button and would pin the tip open.
export function Tip({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div
      id={id}
      role="tooltip"
      className="pointer-events-none absolute bottom-full left-0 z-20 mb-2 w-[min(16rem,calc(100vw-3.5rem))] rounded-xl border border-border bg-surface px-3 py-2.5 text-[12px] leading-snug text-text opacity-0 shadow-lift transition-opacity duration-150 motion-reduce:transition-none group-has-[:focus-visible]/tip:opacity-100 group-hover/tip:opacity-100"
    >
      <strong className="block text-[13px] font-semibold">{title}</strong>
      <span className="mt-0.5 block">{children}</span>
    </div>
  );
}

export const chip =
  "inline-flex h-8 items-center gap-1 rounded-full border border-accent/50 bg-accent/15 pl-3 pr-2 text-[13px] font-medium text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const phoneCircleBtn =
  "grid size-10 flex-none place-items-center rounded-full text-muted hover:bg-bg hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const sendClass =
  "grid flex-none place-items-center text-on-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function SendButton({ disabled, ready, phone, onStop }: { disabled: boolean; ready: boolean; phone: boolean; onStop: () => void }) {
  const size = phone ? "size-10 rounded-full" : "size-9 rounded-xl";
  if (disabled) {
    return (
      <PressButton type="button" aria-label="Stop" onClick={onStop} className={`${sendClass} ${size} bg-warn-bar shadow-soft`}>
        <StopIcon />
      </PressButton>
    );
  }
  return (
    <PressButton
      type="submit"
      aria-label="Send"
      disabled={!ready}
      className={`${sendClass} ${size} transition-[background-color,opacity] duration-200 motion-reduce:transition-none ${ready ? "bg-accent shadow-soft" : "bg-muted opacity-40"}`}
    >
      <SendIcon />
    </PressButton>
  );
}

export function PhoneChips({
  webOn,
  illustrateOn,
  videoOn,
  onWebOff,
  onIllustrateOff,
  onVideoOff,
}: {
  webOn: boolean;
  illustrateOn: boolean;
  videoOn: boolean;
  onWebOff: () => void;
  onIllustrateOff: () => void;
  onVideoOff: () => void;
}) {
  return (
    <>
      {webOn && (
        <button type="button" aria-label="Turn off web search" onClick={onWebOff} className={chip}>
          Web on <CloseIcon width={12} height={12} />
        </button>
      )}
      {illustrateOn && (
        <button type="button" aria-label="Turn off illustrate" onClick={onIllustrateOff} className={chip}>
          Illustrate on <CloseIcon width={12} height={12} />
        </button>
      )}
      {videoOn && (
        <button type="button" aria-label="Turn off video" onClick={onVideoOff} className={chip}>
          Video on <CloseIcon width={12} height={12} />
        </button>
      )}
    </>
  );
}

export function ComposerNotice({
  notice,
  blockedImages,
  blockedVideos,
  canAttachVideo,
  providerName,
}: {
  notice: string | null;
  blockedImages: boolean;
  blockedVideos: boolean;
  canAttachVideo: boolean;
  providerName: string | null;
}) {
  const blocked = blockedImages || blockedVideos;
  if (!notice && !blocked) return null;
  const name = providerName ?? "This provider";
  const text = !blocked
    ? notice
    : blockedImages && blockedVideos
      ? "Remove the attached images and videos below, or switch back to a provider that supports them."
      : blockedImages
        ? `${name} can't read images. Remove them below or switch to a vision-capable provider.`
        : !canAttachVideo
          ? `${name} doesn't support reference videos. Remove them below or switch to a ModelArk Seedance or BeatAPI provider.`
          : "Turn Video on to send reference videos, or remove them below.";
  return (
    <p role="status" className="mb-2 rounded-xl bg-warn-bg px-3 py-2 text-[13px] text-warn-bar">
      {text}
    </p>
  );
}

export function DropOverlay({
  canAttach,
  canAttachVideoNow,
  managed,
  providerName,
}: {
  canAttach: boolean;
  canAttachVideoNow: boolean;
  managed: boolean;
  providerName: string | null;
}) {
  const message =
    canAttach && canAttachVideoNow
      ? "Drop images or reference videos to attach"
      : canAttachVideoNow
        ? "Drop reference videos to attach"
        : canAttach
          ? "Drop images to attach"
          : managed
            ? "Images are not part of the free trial"
            : `${providerName ?? "This provider"} can't read images`;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[inherit] bg-surface/90 text-[14px] font-medium text-accent"
    >
      {message}
    </div>
  );
}

export function ComposerHint({
  webOn,
  inList,
  canAttach,
  canAttachVideoNow,
}: {
  webOn: boolean;
  inList: boolean;
  canAttach: boolean;
  canAttachVideoNow: boolean;
}) {
  const media =
    canAttach && canAttachVideoNow
      ? " · Paste or drop images or videos"
      : canAttach
        ? " · Paste or drop images"
        : canAttachVideoNow
          ? " · Paste or drop MP4/MOV videos"
          : "";
  return (
    <p className={`mt-2 text-center text-xs [@media(pointer:coarse)]:hidden ${webOn ? "text-accent" : "text-muted"}`}>
      {webOn
        ? "Web search on · your message is sent to Tavily"
        : inList
          ? "Enter adds an item · Enter on an empty item ends the list · Ctrl+Enter sends"
          : `Enter sends · Shift+Enter for a new line${media}`}
    </p>
  );
}

export const sheetRow =
  "flex min-h-[60px] w-full items-center gap-3.5 border-t border-border py-2 text-left text-[16px] leading-[1.3] focus-visible:rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

// Switch drawn from aria-pressed on the row, so the button stays the single source of truth.
export const sw =
  "relative h-7 w-[46px] flex-none rounded-full bg-border transition-colors duration-200 motion-reduce:transition-none after:absolute after:left-[3px] after:top-[3px] after:size-[22px] after:rounded-full after:bg-surface after:shadow-soft after:transition-transform after:duration-200 motion-reduce:after:transition-none group-aria-pressed/row:bg-accent group-aria-pressed/row:after:translate-x-[18px]";

export function SheetText({ title, hint }: { title: string; hint: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      {title}
      <small className="text-[13px] text-muted">{hint}</small>
    </span>
  );
}

export function TrialBannerView({ banner, onAddProvider }: { banner: NonNullable<ReturnType<typeof trialBanner>>; onAddProvider?: () => void }) {
  if (banner.kind === "ended") {
    return (
      <div role="status" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-warn-bg px-3 py-2 text-[13px] text-warn-bar">
        <span className="min-w-0 flex-1">{TRIAL_ENDED}</span>
        {onAddProvider && (
          <Button variant="bare" onClick={onAddProvider} className="rounded px-2 py-1 font-medium underline">
            Open Providers
          </Button>
        )}
      </div>
    );
  }
  return (
    <div className="mb-1.5 flex">
      <span
        role="status"
        className={`inline-flex h-6 items-center rounded-full border px-2.5 text-[12px] ${
          banner.kind === "last" ? "border-warn-bar/40 bg-warn-bg text-warn-bar" : "border-border bg-surface text-muted"
        }`}
      >
        {bannerText(banner)}
      </span>
    </div>
  );
}

export function Thumbs({ attachments, preparing, onRemove }: { attachments: Attachment[]; preparing: number; onRemove: (id: string) => void }) {
  if (attachments.length === 0 && preparing === 0) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-2 px-1 pt-1" aria-label="Attached images">
      {attachments.map((a, i) => (
        <li key={a.id} className="group/thumb relative">
          <img
            src={a.preview}
            alt={`Attached image ${i + 1}`}
            className="size-16 rounded-lg border border-border object-cover"
          />
          <Button variant="bare"
            type="button"
            aria-label={`Remove image ${i + 1}`}
            onClick={() => onRemove(a.id)}
            className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-border bg-surface text-muted shadow-soft hover:text-text"
          >
            <CloseIcon width={11} height={11} />
          </Button>
        </li>
      ))}
      {Array.from({ length: preparing }, (_, i) => (
        <li
          key={`prep-${i}`}
          role="status"
          aria-label="Preparing image"
          className="size-16 animate-pulse rounded-lg border border-border bg-bubble"
        />
      ))}
    </ul>
  );
}

function formatDuration(seconds: number): string {
  const rounded = Math.round(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return mins > 0 ? `${mins}:${String(secs).padStart(2, "0")}` : `${rounded}s`;
}

export function VideoThumbs({
  videos,
  preparing,
  onRemove,
}: {
  videos: VideoAttachment[];
  preparing: number;
  onRemove: (id: string) => void;
}) {
  if (videos.length === 0 && preparing === 0) return null;
  return (
    <ul className="mb-2 flex flex-wrap gap-2 px-1 pt-1" aria-label="Attached reference videos">
      {videos.map((v, i) => (
        <li
          key={v.id}
          className="group/vthumb relative flex max-w-[220px] items-center gap-2 rounded-xl border border-border bg-bg/70 py-1.5 pl-1.5 pr-7"
        >
          <div className="relative flex size-10 flex-none items-center justify-center overflow-hidden rounded-lg border border-border bg-bubble text-muted">
            <video src={v.preview} muted playsInline preload="metadata" aria-hidden="true" className="size-full object-cover" />
            <VideoIcon width={14} height={14} className="pointer-events-none absolute text-white drop-shadow" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="block truncate text-[12px] font-medium text-text">{v.name}</span>
            <span className="block text-[11px] text-muted">
              {v.duration !== undefined ? `${formatDuration(v.duration)} · ` : ""}
              {v.mediaType === "video/quicktime" ? "MOV" : "MP4"}
            </span>
          </div>
          <Button
            variant="bare"
            type="button"
            aria-label={`Remove reference video ${i + 1}`}
            onClick={() => onRemove(v.id)}
            className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-bubble hover:text-text"
          >
            <CloseIcon width={12} height={12} />
          </Button>
        </li>
      ))}
      {Array.from({ length: preparing }, (_, i) => (
        <li
          key={`vprep-${i}`}
          role="status"
          aria-label="Preparing reference video"
          className="h-[54px] w-36 animate-pulse rounded-xl border border-border bg-bubble"
        />
      ))}
    </ul>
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
  // Closes the sheet and opens the picker; only called when the provider reads images.
  onAttach: () => void;
  onAttachVideo?: () => void;
  onWeb: () => void;
  onIllustrate: () => void;
  onVideo?: () => void;
}

export function AddSheet({ open, onClose, vision, providerName, unsupported, web, illustrate, canIllustrate, video = false, canVideo = false, canAttachVideo = false, videoLimits = DEFAULT_CLIP_LIMITS, onAttach, onAttachVideo, onWeb, onIllustrate, onVideo }: SheetProps) {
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
