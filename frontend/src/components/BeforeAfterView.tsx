import { animated, useSpring } from "@react-spring/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "../hooks/useReducedMotion";
import { downloadSideBySide } from "../lib/stitchImages";
import { AttachedImage } from "./AttachedImage";
import { CloseIcon, DownloadIcon, ExpandIcon } from "./icons";
import { SpoilerVeil } from "./SpoilerVeil";
import { Button, focusRing } from "./ui";

type Mode = "side-by-side" | "slider" | "after";
type LightboxMode = "side-by-side" | "slider";

interface Props {
  beforeUrl: string;
  afterUrl: string;
  afterId?: string;
  label: string;
  filename?: string;
}

const MODES: { value: Mode; label: string }[] = [
  { value: "side-by-side", label: "Side by side" },
  { value: "slider", label: "Slider" },
  { value: "after", label: "After only" },
];

const LIGHTBOX_MODES: { value: LightboxMode; label: string }[] = [
  { value: "side-by-side", label: "Side by side" },
  { value: "slider", label: "Slider" },
];

const BADGE =
  "pointer-events-none absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs";

interface SliderStageProps {
  beforeUrl: string;
  afterUrl: string;
  label: string;
  split: number;
  onSplitChange: (split: number) => void;
  onBeforeError: () => void;
  className?: string;
  imageClassName?: string;
}

function BeforeAfterSliderStage({
  beforeUrl,
  afterUrl,
  label,
  split,
  onSplitChange,
  onBeforeError,
  className = "relative select-none overflow-hidden rounded-xl border border-border bg-surface touch-none",
  imageClassName = "block w-full",
}: SliderStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);

  function updateSplitFromClientX(clientX: number) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.round(((clientX - rect.left) / rect.width) * 100);
    onSplitChange(Math.min(100, Math.max(0, pct)));
  }

  return (
    <div
      ref={stageRef}
      onPointerDown={(e) => {
        if (e.target instanceof HTMLInputElement) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        updateSplitFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.buttons !== 1) return;
        updateSplitFromClientX(e.clientX);
      }}
      className={className}
    >
      <img src={afterUrl} alt={`${label} (after)`} draggable={false} className={imageClassName} />
      <img
        src={beforeUrl}
        alt={`${label} (before)`}
        draggable={false}
        onError={onBeforeError}
        style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
        className="pointer-events-none absolute inset-0 size-full object-cover"
      />
      <span className={BADGE}>Before</span>
      <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
        After
      </span>
      <div
        aria-hidden="true"
        style={{ left: `${split}%` }}
        className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.6)]"
      >
        <span className="absolute left-1/2 top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/80 bg-black/65 text-[11px] font-semibold text-white shadow">
          ↔
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={split}
        aria-label="Before and after split"
        onChange={(e) => onSplitChange(Number(e.target.value))}
        className="absolute inset-0 m-0 size-full cursor-ew-resize opacity-0"
      />
    </div>
  );
}

interface LightboxProps {
  beforeUrl: string;
  afterUrl: string;
  afterId?: string;
  label: string;
  initialMode: LightboxMode;
  split: number;
  onSplitChange: (split: number) => void;
  saving: boolean;
  onDownload: () => void;
  onBeforeError: () => void;
  onClose: () => void;
}

function SideBySideLightbox({
  beforeUrl,
  afterUrl,
  afterId,
  label,
  initialMode,
  split,
  onSplitChange,
  saving,
  onDownload,
  onBeforeError,
  onClose,
}: LightboxProps) {
  const calm = useReducedMotion();
  const [viewMode, setViewMode] = useState<LightboxMode>(initialMode);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const closingRef = useRef(false);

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [close]);

  const hudPill =
    "cursor-pointer rounded-full px-3 py-1.5 text-xs font-medium text-white/75 transition-colors hover:text-white aria-pressed:bg-white/20 aria-pressed:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  const hudBtn =
    "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full bg-white/10 px-3.5 py-2 text-xs font-medium text-white/95 backdrop-blur-sm transition-colors hover:bg-white/20 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${label} side-by-side comparison`}
      className="fixed inset-0 z-[60] flex flex-col select-none text-white"
    >
      <animated.div
        aria-hidden="true"
        style={{ opacity: chrome.opacity }}
        onClick={close}
        className="absolute inset-0 bg-[#12100d]/95 backdrop-blur-md"
      />

      <animated.header
        style={{ opacity: chrome.opacity }}
        className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top,0px))]"
      >
        <div
          role="group"
          aria-label="Enlarged comparison mode"
          className="inline-flex rounded-full border border-white/15 bg-white/10 p-0.5 backdrop-blur-sm"
        >
          {LIGHTBOX_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              aria-pressed={viewMode === m.value}
              onClick={() => setViewMode(m.value)}
              className={hudPill}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onDownload}
            aria-label="Download side-by-side"
            className={hudBtn}
          >
            <DownloadIcon width={15} height={15} />
            <span className="max-[560px]:hidden">{saving ? "Preparing PNG…" : "Download side-by-side"}</span>
          </button>

          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close side-by-side viewer"
            onClick={close}
            className="grid size-11 place-items-center rounded-full bg-white/15 text-white backdrop-blur-sm transition-colors hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <CloseIcon width={18} height={18} />
          </button>
        </div>
      </animated.header>

      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className="relative z-10 flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] pt-2 sm:px-6"
      >
        <animated.div
          style={{
            opacity: chrome.opacity,
            transform: chrome.scale.to((s) => `scale(${s})`),
          }}
          className="flex max-h-full w-full max-w-[1600px] items-center justify-center"
        >
          {viewMode === "side-by-side" ? (
            <div className="grid max-h-full w-full grid-cols-2 items-center gap-2 sm:gap-4">
              <div className="relative flex justify-end">
                <div className="relative inline-block max-w-full">
                  <img
                    src={beforeUrl}
                    alt={`${label} (before)`}
                    draggable={false}
                    onError={onBeforeError}
                    className="block max-h-[calc(100dvh-6rem)] max-w-full rounded-xl object-contain shadow-lift"
                  />
                  <span className={BADGE}>Before</span>
                </div>
              </div>
              <div className="relative flex justify-start">
                <div className="relative inline-block max-w-full">
                  <SpoilerVeil mediaId={afterId} kind="image">
                    <img
                      src={afterUrl}
                      alt={`${label} (after)`}
                      draggable={false}
                      className="block max-h-[calc(100dvh-6rem)] max-w-full rounded-xl object-contain shadow-lift"
                    />
                  </SpoilerVeil>
                  <span className={BADGE}>After</span>
                </div>
              </div>
            </div>
          ) : (
            <BeforeAfterSliderStage
              beforeUrl={beforeUrl}
              afterUrl={afterUrl}
              label={label}
              split={split}
              onSplitChange={onSplitChange}
              onBeforeError={onBeforeError}
              className="relative inline-block max-h-[calc(100dvh-6rem)] max-w-full select-none overflow-hidden rounded-xl border border-white/15 bg-black shadow-lift touch-none"
              imageClassName="block max-h-[calc(100dvh-6rem)] max-w-full object-contain"
            />
          )}
        </animated.div>
      </div>
    </div>,
    document.body,
  );
}

export function BeforeAfterView({ beforeUrl, afterUrl, afterId, label, filename = "before-after.png" }: Props) {
  const [mode, setMode] = useState<Mode>("side-by-side");
  const [beforeExpired, setBeforeExpired] = useState(false);
  const [split, setSplit] = useState(50);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const openTriggerRef = useRef<HTMLButtonElement>(null);

  if (beforeExpired) {
    return <AttachedImage url={afterUrl} label={label} />;
  }

  async function saveStitched() {
    setSaving(true);
    setSaveError(null);
    try {
      await downloadSideBySide(beforeUrl, afterUrl, filename);
    } catch (err) {
      setSaveError((err as Error).message || "Could not export side-by-side image.");
    } finally {
      setSaving(false);
    }
  }

  const pill = `cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft ${focusRing}`;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Comparison view" className="inline-flex rounded-lg border border-border bg-bg p-0.5">
          {MODES.map((m) => (
            <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => setMode(m.value)} className={pill}>
              {m.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            ref={openTriggerRef}
            variant="link"
            className="inline-flex items-center gap-1 text-[12px]"
            onClick={() => setLightboxOpen(true)}
          >
            <ExpandIcon width={13} height={13} />
            Open side-by-side
          </Button>
          <Button
            variant="link"
            className="inline-flex items-center gap-1 text-[12px]"
            disabled={saving}
            onClick={() => void saveStitched()}
          >
            <DownloadIcon width={13} height={13} />
            {saving ? "Preparing PNG…" : "Download side-by-side"}
          </Button>
        </div>
      </div>

      {mode === "side-by-side" && (
        <div className="grid grid-cols-2 gap-2">
          <div className="relative">
            <AttachedImage url={beforeUrl} label={`${label} (before)`} wide onExpired={() => setBeforeExpired(true)} />
            <span className={BADGE}>Before</span>
          </div>
          <div className="relative">
            <AttachedImage url={afterUrl} label={`${label} (after)`} mediaId={afterId} wide />
            <span className={BADGE}>After</span>
          </div>
        </div>
      )}

      {mode === "slider" && (
        <BeforeAfterSliderStage
          beforeUrl={beforeUrl}
          afterUrl={afterUrl}
          label={label}
          split={split}
          onSplitChange={setSplit}
          onBeforeError={() => setBeforeExpired(true)}
        />
      )}

      {mode === "after" && <AttachedImage url={afterUrl} label={label} mediaId={afterId} />}

      {saveError && <p role="alert" className="text-xs text-warn-bar">{saveError}</p>}

      {lightboxOpen && (
        <SideBySideLightbox
          beforeUrl={beforeUrl}
          afterUrl={afterUrl}
          afterId={afterId}
          label={label}
          initialMode={mode === "slider" ? "slider" : "side-by-side"}
          split={split}
          onSplitChange={setSplit}
          saving={saving}
          onDownload={() => void saveStitched()}
          onBeforeError={() => {
            setLightboxOpen(false);
            setBeforeExpired(true);
          }}
          onClose={() => {
            setLightboxOpen(false);
            openTriggerRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </div>
  );
}
