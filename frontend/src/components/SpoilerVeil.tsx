import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
  type TouchEvent,
} from "react";
import { useVeilSlider } from "../hooks/useVeilSlider";
import { createVeilScene, type VeilScene } from "../lib/veil/scene";
import { useIsMediaVeiled, useSpoilers } from "../store/spoilers";
import { ChevronLeftIcon, ChevronRightIcon, SparklesIcon } from "./icons";
import { cx } from "./ui/styles";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface Props {
  mediaId?: string;
  kind: "image" | "video";
  // Compact mode fits tight square gallery tiles without a horizontal slider track.
  compact?: boolean;
  className?: string;
  children: ReactNode;
}

const CROSSFADE_SECONDS = 0.18;
const SLIDE_FINISH_MS = 160;
const DRAG_PX = 10;

export function SpoilerVeil({
  mediaId,
  kind,
  compact = false,
  className,
  children,
}: Props) {
  const veiled = useIsMediaVeiled(mediaId);
  const [dissolving, setDissolving] = useState(false);
  // The canvas covers the picture by itself; before that (still loading, unreadable) a clipped blur overlay does.
  const [covered, setCovered] = useState(false);
  // Stays wrapped after the reveal: dropping the wrapper would remount the video and flash it black.
  const [wrappedId, setWrappedId] = useState(veiled ? mediaId : undefined);
  if (veiled && wrappedId !== mediaId) setWrappedId(mediaId);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<VeilScene | null>(null);
  const dissolvingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const active = Boolean(mediaId) && (veiled || dissolving);

  const finishSlideReveal = useCallback(() => {
    if (dissolvingRef.current || !mediaId) return;
    dissolvingRef.current = true;
    setDissolving(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      dissolvingRef.current = false;
      useSpoilers.getState().reveal(mediaId);
      setDissolving(false);
    }, SLIDE_FINISH_MS);
  }, [mediaId]);

  const slider = useVeilSlider({
    active,
    compact,
    covered,
    mediaId,
    reducedMotion: prefersReducedMotion,
    dissolvingRef,
    containerRef,
    sceneRef,
    onComplete: finishSlideReveal,
  });

  // If the user switches chats mid-dissolve, still commit the reveal so it stays unlocked.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      if (dissolvingRef.current && mediaId)
        useSpoilers.getState().reveal(mediaId);
      dissolvingRef.current = false;
      setDissolving(false);
    };
  }, [mediaId]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!active || !container || !canvas) return;
    const scene = createVeilScene({
      container,
      canvas,
      compact,
      still: prefersReducedMotion(),
      onCover: setCovered,
    });
    sceneRef.current = scene;
    if (slider.progressRef.current > 0)
      scene?.setWipe(slider.progressRef.current, slider.directionRef.current);
    return () => {
      scene?.destroy();
      sceneRef.current = null;
      setCovered(false);
    };
  }, [active, compact, mediaId, slider.directionRef, slider.progressRef]);

  if (!mediaId || (!active && wrappedId !== mediaId)) {
    return <>{children}</>;
  }

  function startTapReveal(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    e.preventDefault();
    if (slider.suppressClickRef.current) {
      slider.suppressClickRef.current = false;
      return;
    }
    if (dissolvingRef.current || !mediaId) return;
    const press = slider.pressRef.current;
    slider.pressRef.current = null;
    // `detail` is 0 for a keyboard click, which has no position.
    if (
      e.detail > 0 &&
      press &&
      Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX
    )
      return;

    slider.stopSpring();
    const seconds = prefersReducedMotion()
      ? CROSSFADE_SECONDS
      : ((e.detail > 0
          ? sceneRef.current?.reveal(e.clientX, e.clientY)
          : sceneRef.current?.reveal()) ?? CROSSFADE_SECONDS);
    dissolvingRef.current = true;
    setDissolving(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      dissolvingRef.current = false;
      useSpoilers.getState().reveal(mediaId);
      setDissolving(false);
    }, seconds * 1000);
  }

  function stopTouchPropagation(e: TouchEvent) {
    e.stopPropagation();
  }

  const compactPill = cx(
    "border border-white/30 bg-[#15120f] text-white shadow-soft transition duration-150 group-hover/veil:scale-105 group-active/veil:scale-95",
    // Two tones, so the ring shows on both dark and bright pictures.
    "group-focus-visible/veil:shadow-[0_0_0_2px_#15120f,0_0_0_4px_#fff,0_0_0_6px_#15120f]",
    dissolving && "scale-110 opacity-0",
  );

  return (
    <div
      ref={containerRef}
      data-spoiler-state={
        dissolving ? "dissolving" : active ? "veiled" : "revealed"
      }
      className={cx(
        "relative",
        active && "overflow-hidden",
        compact ? "size-full rounded-lg" : "inline-block max-w-full rounded-xl",
        className,
      )}
    >
      <div
        className={cx(
          compact && "size-full",
          active && "pointer-events-none select-none",
        )}
      >
        {children}
      </div>

      {active && (
        <>
          {!covered && (
            <>
              <div
                ref={slider.fallbackRef}
                aria-hidden="true"
                className={cx(
                  "pointer-events-none absolute inset-0 bg-[#15120f]/45 backdrop-blur-2xl",
                  dissolving &&
                    "transition-opacity duration-300 motion-reduce:duration-200 opacity-0",
                )}
              />
              <div
                ref={slider.fallbackSeamRef}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 z-[2] w-[2px] -translate-x-1/2 bg-[#fffcf5]/90 opacity-0 shadow-[0_0_8px_rgba(0,0,0,0.55)]"
              />
            </>
          )}

          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className={cx(
              "pointer-events-none absolute left-0 top-0 max-w-none motion-reduce:transition-opacity motion-reduce:duration-200",
              dissolving && "motion-reduce:opacity-0",
            )}
          />

          <button
            type="button"
            onPointerDown={slider.onVeilPointerDown}
            onPointerMove={slider.onVeilPointerMove}
            onPointerUp={(e) => slider.finishVeilPointer(e, false)}
            onPointerCancel={(e) => slider.finishVeilPointer(e, true)}
            onTouchMove={(e) => {
              if (slider.pressRef.current?.sliding) e.stopPropagation();
            }}
            onClick={startTapReveal}
            aria-label={
              kind === "video" ? "Reveal hidden video" : "Reveal hidden image"
            }
            title={
              compact
                ? "Tap to reveal"
                : "Tap or slide from either side to reveal"
            }
            className={cx(
              "group/veil absolute inset-0 z-10 grid cursor-pointer place-items-center bg-transparent focus:outline-none",
              !compact && "touch-pan-y",
              slider.dragging && "cursor-grabbing",
            )}
          >
            {compact && (
              <span
                className={cx(
                  "grid size-9 place-items-center rounded-full",
                  compactPill,
                )}
              >
                <SparklesIcon width={15} height={15} />
              </span>
            )}
          </button>

          {!compact && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex justify-center p-3">
              <div
                ref={slider.sliderRef}
                role="slider"
                tabIndex={dissolving ? -1 : 0}
                data-wipe-direction="ltr"
                aria-label={
                  kind === "video"
                    ? "Slide to reveal hidden video"
                    : "Slide to reveal hidden image"
                }
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={0}
                aria-valuetext="0% revealed"
                onPointerDown={slider.onSliderPointerDown}
                onPointerMove={slider.onSliderPointerMove}
                onPointerUp={(e) => slider.finishSliderPointer(e, false)}
                onPointerCancel={(e) => slider.finishSliderPointer(e, true)}
                onTouchStart={stopTouchPropagation}
                onTouchMove={stopTouchPropagation}
                onTouchEnd={stopTouchPropagation}
                onKeyDown={slider.onSliderKeyDown}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
                className={cx(
                  "pointer-events-auto relative flex h-10 w-[min(236px,calc(100%-0.5rem))] min-w-[100px] cursor-grab items-center justify-between overflow-hidden rounded-full border border-white/30 bg-[#15120f]/90 p-1 text-white shadow-soft backdrop-blur-md select-none touch-none transition-[opacity,transform,border-color] duration-150",
                  "hover:border-white/45 focus:outline-none focus-visible:shadow-[0_0_0_2px_#15120f,0_0_0_4px_#fff,0_0_0_6px_#15120f]",
                  slider.dragging && "cursor-grabbing border-white/55",
                  dissolving && "pointer-events-none scale-95 opacity-0",
                )}
              >
                <span
                  ref={slider.fillRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1 top-1 w-8 rounded-full bg-white/20 opacity-0"
                />

                <span
                  ref={slider.leftThumbRef}
                  aria-hidden="true"
                  className="pointer-events-none relative z-10 grid size-8 shrink-0 place-items-center will-change-transform"
                >
                  <span
                    className={cx(
                      "grid size-8 place-items-center rounded-full transition-[transform,background-color,color] duration-150",
                      slider.direction === "rtl"
                        ? "bg-white/15 text-white/80"
                        : "bg-white text-[#15120f] shadow-[0_1px_4px_rgba(0,0,0,0.4)]",
                      slider.dragging && slider.direction === "ltr" && "scale-105",
                    )}
                  >
                    <ChevronRightIcon width={16} height={16} strokeWidth={2.2} />
                  </span>
                </span>

                <span
                  ref={slider.labelRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 px-10 text-xs font-medium tracking-[0.01em] text-white/95"
                >
                  <SparklesIcon
                    width={13}
                    height={13}
                    className="shrink-0 opacity-85"
                  />
                  <span className="truncate">Slide to reveal</span>
                </span>

                <span
                  ref={slider.rightThumbRef}
                  aria-hidden="true"
                  className="pointer-events-none relative z-10 grid size-8 shrink-0 place-items-center will-change-transform"
                >
                  <span
                    className={cx(
                      "grid size-8 place-items-center rounded-full transition-[transform,background-color,color] duration-150",
                      slider.direction === "rtl"
                        ? "bg-white text-[#15120f] shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
                        : "bg-white/15 text-white/80",
                      slider.dragging && slider.direction === "rtl" && "scale-105",
                    )}
                  >
                    <ChevronLeftIcon width={16} height={16} strokeWidth={2.2} />
                  </span>
                </span>
              </div>
            </div>
          )}
        </>
      )}
      <span role="status" className="sr-only">
        {active ? "" : kind === "video" ? "Video revealed" : "Image revealed"}
      </span>
    </div>
  );
}
