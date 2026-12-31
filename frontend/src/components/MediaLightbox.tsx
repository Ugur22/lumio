import { animated, useSpring } from "@react-spring/web";
import { useCallback, useEffect, useRef, useState, type TouchEvent } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { APP_NAME } from "../lib/brand";
import { mediaDateLabel, type ChatMediaItem } from "../lib/chatMedia";
import type { Origin } from "./ImageLightbox";
import {
  ChatIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  GridIcon,
  ImageIcon,
  JumpIcon,
  UserIcon,
} from "./icons";
import { MediaCaption } from "./MediaCaption";
import { MediaFilmstrip } from "./MediaFilmstrip";
import { SpoilerVeil } from "./SpoilerVeil";

interface Props {
  items: ChatMediaItem[];
  index: number;
  onIndexChange: (index: number) => void;
  getOrigin?: () => Origin | null;
  showGridButton?: boolean;
  showChatOrigin?: boolean;
  onOpenGallery?: () => void;
  onSaveAsCharacter?: (item: ChatMediaItem) => void;
  onSaveAsShot?: (prompt: string) => void;
  onJumpToMessage: (item: ChatMediaItem) => void;
  onClose: () => void;
}

const SWIPE_THRESHOLD = 52;
const DISMISS_THRESHOLD = 90;

export function MediaLightbox({
  items,
  index,
  onIndexChange,
  getOrigin,
  showGridButton = false,
  showChatOrigin = false,
  onOpenGallery,
  onSaveAsCharacter,
  onSaveAsShot,
  onJumpToMessage,
  onClose,
}: Props) {
  const calm = useReducedMotion();
  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const item = items[safeIndex];

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const closingRef = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [expandedCaption, setExpandedCaption] = useState(false);
  const [failedKeys, setFailedKeys] = useState<Record<string, boolean>>({});

  const [chrome, chromeApi] = useSpring(() => ({
    opacity: 0,
    scale: 0.96,
    immediate: calm,
  }));

  useEffect(() => {
    closeButtonRef.current?.focus();
    chromeApi.start({
      opacity: 1,
      scale: 1,
      immediate: calm,
      config: { tension: 320, friction: 30 },
    });
  }, [chromeApi, calm]);

  // Reset caption expand state when switching items.
  useEffect(() => {
    setExpandedCaption(false);
  }, [safeIndex]);

  // Preload immediate image neighbors so arrowing/swiping feels instantaneous.
  useEffect(() => {
    for (const offset of [-1, 1]) {
      const neighbor = items[safeIndex + offset];
      if (neighbor && neighbor.kind === "image") {
        const preload = new Image();
        preload.src = neighbor.url;
      }
    }
  }, [items, safeIndex]);

  const close = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (calm) {
      onClose();
      return;
    }
    chromeApi.start({
      opacity: 0,
      scale: 0.96,
      config: { tension: 380, friction: 34 },
      onRest: (res) => {
        if (res.finished) onClose();
      },
    });
  }, [calm, chromeApi, onClose]);

  const canPrev = safeIndex > 0;
  const canNext = safeIndex < items.length - 1;

  const goPrev = useCallback(() => {
    if (canPrev) onIndexChange(safeIndex - 1);
  }, [canPrev, onIndexChange, safeIndex]);

  const goNext = useCallback(() => {
    if (canNext) onIndexChange(safeIndex + 1);
  }, [canNext, onIndexChange, safeIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (expandedCaption) setExpandedCaption(false);
        else close();
      } else if (
        e.target instanceof HTMLElement &&
        e.target.getAttribute("role") === "slider"
      ) {
        return;
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      } else if (e.key === "Home" && items.length > 0) {
        e.preventDefault();
        onIndexChange(0);
      } else if (e.key === "End" && items.length > 0) {
        e.preventDefault();
        onIndexChange(items.length - 1);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [close, expandedCaption, goPrev, goNext, items.length, onIndexChange]);

  // Read origin once on mount to keep signature compatible if caller passes a FLIP origin.
  useEffect(() => {
    getOrigin?.();
  }, [getOrigin]);

  if (!item) return null;

  const sender = item.role === "user" ? "You" : APP_NAME;
  const dateLabel = mediaDateLabel(item.created);
  const failed = Boolean(failedKeys[item.key]);

  function onTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;
    touchStart.current = { x: t.clientX, y: t.clientY };
    setDrag({ x: 0, y: 0 });
  }

  function onTouchMove(e: TouchEvent) {
    if (!touchStart.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - touchStart.current.x;
    const dy = t.clientY - touchStart.current.y;
    if (Math.abs(dx) > Math.abs(dy)) {
      setDrag({ x: dx, y: 0 });
    } else if (dy > 0) {
      setDrag({ x: 0, y: dy });
    }
  }

  function onTouchEnd() {
    const { x, y } = drag;
    touchStart.current = null;
    setDrag({ x: 0, y: 0 });
    if (y > DISMISS_THRESHOLD) {
      close();
    } else if (x <= -SWIPE_THRESHOLD) {
      goNext();
    } else if (x >= SWIPE_THRESHOLD) {
      goPrev();
    }
  }

  const hudBtn =
    "inline-flex items-center justify-center min-h-11 min-w-11 gap-1.5 rounded-full bg-white/10 px-3 py-2 text-xs font-medium text-white/95 backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Media viewer (${safeIndex + 1} of ${items.length}): ${item.label}`}
      className="fixed inset-0 z-[60] flex flex-col select-none text-white"
    >
      <animated.div
        aria-hidden="true"
        style={{ opacity: chrome.opacity }}
        onClick={close}
        className="absolute inset-0 bg-[#12100d]/95 backdrop-blur-md"
      />

      {/* Top HUD */}
      <animated.header
        style={{ opacity: chrome.opacity }}
        className="relative z-10 flex items-center justify-between gap-2 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top,0px))]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex-none rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold tabular-nums text-white">
            {safeIndex + 1} / {items.length}
          </span>
          {showChatOrigin && item.chatTitle && (
            <button
              type="button"
              onClick={() => onJumpToMessage(item)}
              title={`Open "${item.chatTitle}" at this ${item.kind}`}
              className="inline-flex min-h-9 min-w-0 max-w-[16rem] items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-white/22 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <ChatIcon width={13} height={13} className="flex-none opacity-85" />
              <span className="truncate">{item.chatTitle}</span>
            </button>
          )}
          <span className={`truncate text-xs text-white/75 ${showChatOrigin && item.chatTitle ? "max-[720px]:hidden" : ""}`}>
            {sender} · {dateLabel}
          </span>
        </div>

        <div className="flex flex-none items-center gap-1.5">
          {item.kind === "image" && onSaveAsCharacter && (
            <button
              type="button"
              aria-label="Save as character"
              title="Save this image as a reusable character"
              onClick={() => onSaveAsCharacter(item)}
              className={hudBtn}
            >
              <UserIcon width={15} height={15} />
              <span className="max-[640px]:hidden">Save character</span>
            </button>
          )}
          {/* No room for a sixth button on a phone; the same action sits under the picture in the chat. */}
          {item.kind === "image" && item.prompt && onSaveAsShot && (
            <button
              type="button"
              aria-label="Save as shot"
              title="Save this picture's scene to reuse with any character"
              onClick={() => onSaveAsShot(item.prompt!)}
              className={`${hudBtn} max-[640px]:hidden`}
            >
              <ImageIcon width={15} height={15} />
              <span>Save shot</span>
            </button>
          )}
          <button
            type="button"
            aria-label={showChatOrigin && item.chatTitle ? `Open chat ${item.chatTitle}` : "Go to message"}
            title={showChatOrigin && item.chatTitle ? `Open "${item.chatTitle}" at this ${item.kind}` : "Scroll chat to this message"}
            onClick={() => onJumpToMessage(item)}
            className={hudBtn}
          >
            <JumpIcon width={15} height={15} />
            <span className="max-[640px]:hidden">{showChatOrigin ? "Open chat" : "Go to message"}</span>
          </button>

          {showGridButton && onOpenGallery && (
            <button
              type="button"
              aria-label="All media"
              title="View all media in grid"
              onClick={onOpenGallery}
              className={hudBtn}
            >
              <GridIcon width={15} height={15} />
              <span className="max-[640px]:hidden">All media</span>
            </button>
          )}

          <a
            href={item.url}
            download={item.filename}
            aria-label={`Download ${item.kind}`}
            title="Download"
            className="grid size-11 place-items-center rounded-full bg-white/10 text-white/95 backdrop-blur-sm transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <DownloadIcon width={16} height={16} />
          </a>

          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close media viewer"
            onClick={close}
            className="grid size-11 place-items-center rounded-full bg-white/15 text-white backdrop-blur-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <CloseIcon width={18} height={18} />
          </button>
        </div>
      </animated.header>

      {/* Center Stage */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="relative z-10 flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4 py-2 [container-type:size] sm:px-16"
      >
        {canPrev && (
          <button
            type="button"
            aria-label="Previous media"
            onClick={goPrev}
            className="absolute left-3 z-20 grid size-11 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white max-[640px]:hidden"
          >
            <ChevronLeftIcon width={22} height={22} />
          </button>
        )}

        <animated.div
          style={{
            opacity: chrome.opacity,
            transform: chrome.scale.to(
              (s) => `translate3d(${drag.x}px, ${drag.y}px, 0) scale(${s})`,
            ),
          }}
          className="flex max-h-full max-w-full items-center justify-center"
        >
          {failed ? (
            <div className="rounded-2xl border border-white/15 bg-white/5 px-6 py-8 text-center text-sm text-white/70">
              This {item.kind} is no longer stored.
            </div>
          ) : (
            <SpoilerVeil mediaId={item.id} kind={item.kind}>
              {item.kind === "video" ? (
                <video
                  key={item.key}
                  src={item.url}
                  controls
                  playsInline
                  aria-label={item.label}
                  onError={() => setFailedKeys((prev) => ({ ...prev, [item.key]: true }))}
                  className="max-h-[100cqh] max-w-[min(100cqw,1200px)] rounded-xl bg-black shadow-lift"
                />
              ) : (
                <img
                  key={item.key}
                  src={item.url}
                  alt={item.label}
                  onError={() => setFailedKeys((prev) => ({ ...prev, [item.key]: true }))}
                  className="max-h-[100cqh] max-w-[min(100cqw,1320px)] rounded-xl object-contain shadow-lift"
                />
              )}
            </SpoilerVeil>
          )}
        </animated.div>

        {canNext && (
          <button
            type="button"
            aria-label="Next media"
            onClick={goNext}
            className="absolute right-3 z-20 grid size-11 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white max-[640px]:hidden"
          >
            <ChevronRightIcon width={22} height={22} />
          </button>
        )}
      </div>

      {/* Bottom Caption + Filmstrip */}
      <animated.footer
        style={{ opacity: chrome.opacity }}
        className="relative z-10 flex flex-col items-center gap-2.5 px-4 pb-[max(0.875rem,env(safe-area-inset-bottom,0px))] pt-1"
      >
        <MediaCaption prompt={item.prompt} meta={item.meta} expanded={expandedCaption} onExpandedChange={setExpandedCaption} />

        <MediaFilmstrip items={items} activeIndex={safeIndex} calm={calm} onSelect={onIndexChange} />
      </animated.footer>
    </div>,
    document.body,
  );
}
