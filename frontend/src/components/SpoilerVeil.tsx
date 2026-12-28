import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type TouchEvent,
} from "react";
import {
  createVeilScene,
  type VeilScene,
  type WipeDirection,
} from "../lib/veil/scene";
import {
  clamp01,
  COMPLETE_THRESHOLD,
  isSpringSettled,
  NUDGE_SPRING,
  shouldCommitReveal,
  SLIDER_SPRING,
  stepSpring,
  VelocityTracker,
  type SpringConfig,
} from "../lib/veil/slider";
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
const DIRECTION_LOCK_PX = 3;
const TRACK_PADDING = 4;
const DEFAULT_THUMB_PX = 32;
const DEFAULT_TRAVEL_PX = 196;
const MIN_DYNAMIC_TRAVEL_PX = 48;
const KEY_STEP = 0.1;
const KEY_PAGE_STEP = 0.25;

interface SliderDrag {
  pointerId: number;
  startX: number;
  moved: boolean;
  direction: WipeDirection | "pending";
  /** Anchor coordinate in viewport pixels where progress = 0 for this drag. */
  anchorX: number;
  /** Effective pixel distance from anchorX to 100% revealed. */
  travel: number;
  leftOriginX: number;
  rightOriginX: number;
  fullTravel: number;
}

interface VeilPress {
  pointerId: number;
  x: number;
  y: number;
  sliding: boolean;
  direction: WipeDirection;
  startProgress: number;
  width: number;
}

export function SpoilerVeil({
  mediaId,
  kind,
  compact = false,
  className,
  children,
}: Props) {
  const veiled = useIsMediaVeiled(mediaId);
  const [dissolving, setDissolving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [direction, setDirection] = useState<WipeDirection>("ltr");
  // The canvas covers the picture by itself; before that (still loading, unreadable) a clipped blur overlay does.
  const [covered, setCovered] = useState(false);
  // Stays wrapped after the reveal: dropping the wrapper would remount the video and flash it black.
  const [wrappedId, setWrappedId] = useState(veiled ? mediaId : undefined);
  if (veiled && wrappedId !== mediaId) setWrappedId(mediaId);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fallbackRef = useRef<HTMLDivElement>(null);
  const fallbackSeamRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const leftThumbRef = useRef<HTMLSpanElement>(null);
  const rightThumbRef = useRef<HTMLSpanElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  const sceneRef = useRef<VeilScene | null>(null);
  const dissolvingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const springRafRef = useRef<number>(0);
  const progressRef = useRef(0);
  const directionRef = useRef<WipeDirection>("ltr");
  const velocityRef = useRef(new VelocityTracker());
  const sliderDragRef = useRef<SliderDrag | null>(null);
  const pressRef = useRef<VeilPress | null>(null);
  const suppressClickRef = useRef(false);

  const active = Boolean(mediaId) && (veiled || dissolving);

  const stopSpring = useCallback(() => {
    if (springRafRef.current) {
      cancelAnimationFrame(springRafRef.current);
      springRafRef.current = 0;
    }
  }, []);

  const updateDirection = useCallback((next: WipeDirection) => {
    if (directionRef.current === next) return;
    directionRef.current = next;
    setDirection(next);
  }, []);

  const measureTravel = useCallback((): { thumbWidth: number; travel: number } => {
    const track = sliderRef.current;
    const thumb = leftThumbRef.current;
    const thumbWidth = thumb?.offsetWidth || DEFAULT_THUMB_PX;
    const trackWidth = track?.clientWidth || 0;
    const travel =
      trackWidth > thumbWidth + TRACK_PADDING * 2
        ? trackWidth - thumbWidth - TRACK_PADDING * 2
        : DEFAULT_TRAVEL_PX;
    return { thumbWidth, travel };
  }, []);

  const syncVisuals = useCallback(
    (raw: number, dir: WipeDirection = directionRef.current) => {
      const p = clamp01(raw);
      progressRef.current = p;
      directionRef.current = dir;
      sceneRef.current?.setWipe(p, dir);

      const fallback = fallbackRef.current;
      if (fallback) {
        if (p <= 0) {
          fallback.style.clipPath = "";
        } else {
          fallback.style.clipPath =
            dir === "ltr"
              ? `inset(0 0 0 ${p * 100}%)`
              : `inset(0 ${p * 100}% 0 0)`;
        }
      }
      const seam = fallbackSeamRef.current;
      if (seam) {
        const seamAlpha = p > 0 && p < 1 ? Math.min(1, Math.min(p, 1 - p) * 20) : 0;
        seam.style.left = `${(dir === "ltr" ? p : 1 - p) * 100}%`;
        seam.style.opacity = String(seamAlpha);
      }

      const slider = sliderRef.current;
      if (slider) {
        const pct = Math.round(p * 100);
        slider.setAttribute("aria-valuenow", String(pct));
        slider.setAttribute("aria-valuetext", `${pct}% revealed`);
        slider.setAttribute("data-wipe-direction", dir);
      }

      const { thumbWidth, travel } = measureTravel();
      const offset = p * travel;
      const oppositeFade = Math.max(0, 1 - p * 4);

      const leftThumb = leftThumbRef.current;
      const rightThumb = rightThumbRef.current;
      if (leftThumb && rightThumb) {
        if (dir === "ltr") {
          leftThumb.style.transform = `translate3d(${offset}px, 0, 0)`;
          leftThumb.style.opacity = "1";
          rightThumb.style.transform = "translate3d(0, 0, 0)";
          rightThumb.style.opacity = String(oppositeFade);
        } else {
          rightThumb.style.transform = `translate3d(${-offset}px, 0, 0)`;
          rightThumb.style.opacity = "1";
          leftThumb.style.transform = "translate3d(0, 0, 0)";
          leftThumb.style.opacity = String(oppositeFade);
        }
      }

      const fill = fillRef.current;
      if (fill) {
        if (dir === "ltr") {
          fill.style.left = `${TRACK_PADDING}px`;
          fill.style.right = "";
        } else {
          fill.style.left = "";
          fill.style.right = `${TRACK_PADDING}px`;
        }
        fill.style.width = `${Math.round(thumbWidth + offset)}px`;
        fill.style.opacity = String(p > 0.005 ? Math.min(1, p * 4) : 0);
      }

      const label = labelRef.current;
      if (label) {
        label.style.opacity = String(Math.max(0, 1 - p * 2.6));
      }
    },
    [measureTravel],
  );

  const finishSlideReveal = useCallback(() => {
    if (dissolvingRef.current || !mediaId) return;
    stopSpring();
    sliderDragRef.current = null;
    pressRef.current = null;
    setDragging(false);
    syncVisuals(1, directionRef.current);
    dissolvingRef.current = true;
    setDissolving(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      dissolvingRef.current = false;
      useSpoilers.getState().reveal(mediaId);
      setDissolving(false);
    }, SLIDE_FINISH_MS);
  }, [mediaId, stopSpring, syncVisuals]);

  const animateTo = useCallback(
    (
      target: number,
      initialVelocity: number,
      commitOnRest: boolean,
      config: SpringConfig = SLIDER_SPRING,
    ) => {
      stopSpring();
      const activeDir = directionRef.current;
      if (prefersReducedMotion()) {
        syncVisuals(target, activeDir);
        if (target === 0) updateDirection("ltr");
        if (commitOnRest) finishSlideReveal();
        return;
      }

      let state = { value: progressRef.current, velocity: initialVelocity };
      let lastTime = performance.now();

      const tick = (now: number) => {
        const dt = (now - lastTime) / 1000;
        lastTime = now;
        state = stepSpring(state, target, dt, config);
        syncVisuals(state.value, activeDir);

        if (commitOnRest && state.value >= COMPLETE_THRESHOLD) {
          springRafRef.current = 0;
          finishSlideReveal();
          return;
        }
        if (isSpringSettled(state, target)) {
          springRafRef.current = 0;
          syncVisuals(target, activeDir);
          if (target === 0) updateDirection("ltr");
          if (commitOnRest) finishSlideReveal();
          return;
        }
        springRafRef.current = requestAnimationFrame(tick);
      };

      springRafRef.current = requestAnimationFrame(tick);
    },
    [finishSlideReveal, stopSpring, syncVisuals, updateDirection],
  );

  // If the user switches chats mid-dissolve, still commit the reveal so it stays unlocked.
  useEffect(() => {
    return () => {
      stopSpring();
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      if (dissolvingRef.current && mediaId)
        useSpoilers.getState().reveal(mediaId);
      dissolvingRef.current = false;
      sliderDragRef.current = null;
      pressRef.current = null;
      progressRef.current = 0;
      directionRef.current = "ltr";
      setDirection("ltr");
      setDissolving(false);
      setDragging(false);
    };
  }, [mediaId, stopSpring]);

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
    if (progressRef.current > 0)
      scene?.setWipe(progressRef.current, directionRef.current);
    return () => {
      scene?.destroy();
      sceneRef.current = null;
      setCovered(false);
    };
  }, [active, compact, mediaId]);

  // Keep thumbs and clip-path synced when fallback toggles or the container resizes.
  useEffect(() => {
    if (!active) return;
    syncVisuals(progressRef.current, directionRef.current);
    const slider = sliderRef.current;
    if (!slider || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() =>
      syncVisuals(progressRef.current, directionRef.current),
    );
    ro.observe(slider);
    return () => ro.disconnect();
  }, [active, covered, compact, syncVisuals]);

  if (!mediaId || (!active && wrappedId !== mediaId)) {
    return <>{children}</>;
  }

  function startTapReveal(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    e.preventDefault();
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (dissolvingRef.current || !mediaId) return;
    const press = pressRef.current;
    pressRef.current = null;
    // `detail` is 0 for a keyboard click, which has no position.
    if (
      e.detail > 0 &&
      press &&
      Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX
    )
      return;

    stopSpring();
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

  function onVeilPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (dissolvingRef.current) return;
    const rect = containerRef.current?.getBoundingClientRect();
    pressRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      sliding: false,
      direction: directionRef.current,
      startProgress: progressRef.current,
      width: rect?.width || 240,
    };
  }

  function onVeilPointerMove(e: PointerEvent<HTMLButtonElement>) {
    if (compact || dissolvingRef.current) return;
    const press = pressRef.current;
    if (!press || press.pointerId !== e.pointerId) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;

    if (!press.sliding) {
      if (Math.abs(dx) > DRAG_PX && Math.abs(dx) > Math.abs(dy) * 1.2) {
        press.sliding = true;
        // Pick direction dynamically from initial horizontal motion when starting from rest.
        if (press.startProgress <= 0.02) {
          press.direction = dx >= 0 ? "ltr" : "rtl";
          updateDirection(press.direction);
        }
        stopSpring();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDragging(true);
        velocityRef.current.reset(progressRef.current, performance.now());
      } else {
        return;
      }
    }

    const span = Math.max(80, press.width * 0.85);
    const signedDelta = press.direction === "ltr" ? dx : -dx;
    const next = clamp01(press.startProgress + signedDelta / span);
    syncVisuals(next, press.direction);
    velocityRef.current.push(next, performance.now());
    if (next >= COMPLETE_THRESHOLD) {
      suppressClickRef.current = true;
      finishSlideReveal();
    }
  }

  function finishVeilPointer(e: PointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const press = pressRef.current;
    if (!press || press.pointerId !== e.pointerId || !press.sliding) return;
    pressRef.current = null;
    suppressClickRef.current = true;
    setDragging(false);
    if (cancelled) {
      animateTo(0, 0, false);
      return;
    }
    const velocity = velocityRef.current.velocity(performance.now());
    if (shouldCommitReveal(progressRef.current, velocity)) {
      animateTo(1, Math.max(0, velocity), true);
    } else {
      animateTo(0, Math.min(0, velocity), false);
    }
  }

  function onSliderPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.stopPropagation();
    if (dissolvingRef.current) return;
    stopSpring();

    const track = sliderRef.current;
    const thumb = leftThumbRef.current;
    const trackRect = track?.getBoundingClientRect();
    const thumbRect = thumb?.getBoundingClientRect();
    const thumbWidth =
      thumbRect && thumbRect.width > 0 ? thumbRect.width : DEFAULT_THUMB_PX;
    const trackWidth = trackRect?.width || 0;
    const fullTravel =
      trackWidth > thumbWidth + TRACK_PADDING * 2
        ? trackWidth - thumbWidth - TRACK_PADDING * 2
        : DEFAULT_TRAVEL_PX;
    const leftOriginX = (trackRect?.left ?? 0) + TRACK_PADDING + thumbWidth / 2;
    const rightOriginX = leftOriginX + fullTravel;
    const edgeHit = thumbWidth / 2 + 8;

    let dragDir: WipeDirection | "pending";
    let anchorX: number;
    let travel = fullTravel;

    if (progressRef.current > 0.02) {
      // Mid-flight interruption: stay on the active direction and respect grab offset.
      dragDir = directionRef.current;
      const thumbCenter =
        dragDir === "ltr"
          ? leftOriginX + progressRef.current * fullTravel
          : rightOriginX - progressRef.current * fullTravel;
      const onThumb = Math.abs(e.clientX - thumbCenter) <= edgeHit;
      const grabOffset = onThumb ? e.clientX - thumbCenter : 0;
      anchorX =
        (dragDir === "ltr" ? leftOriginX : rightOriginX) + grabOffset;
      if (!onThumb && trackRect && trackRect.width > 0) {
        const next = clamp01(
          dragDir === "ltr"
            ? (e.clientX - leftOriginX) / fullTravel
            : (rightOriginX - e.clientX) / fullTravel,
        );
        syncVisuals(next, dragDir);
      }
    } else if (e.clientX <= leftOriginX + edgeHit) {
      // Grabbed the left handle: slide left-to-right.
      dragDir = "ltr";
      updateDirection("ltr");
      anchorX = e.clientX;
      travel = Math.max(
        MIN_DYNAMIC_TRAVEL_PX,
        Math.min(fullTravel, rightOriginX - anchorX),
      );
      syncVisuals(0, "ltr");
    } else if (e.clientX >= rightOriginX - edgeHit) {
      // Grabbed the right handle: anchor on the right and slide right-to-left.
      dragDir = "rtl";
      updateDirection("rtl");
      anchorX = e.clientX;
      travel = Math.max(
        MIN_DYNAMIC_TRAVEL_PX,
        Math.min(fullTravel, anchorX - leftOriginX),
      );
      syncVisuals(0, "rtl");
    } else {
      // Touched inside the track: anchor dynamically to this touch point until horizontal motion chooses a side.
      dragDir = "pending";
      anchorX = e.clientX;
      travel = fullTravel;
    }

    sliderDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      moved: false,
      direction: dragDir,
      anchorX,
      travel,
      leftOriginX,
      rightOriginX,
      fullTravel,
    };
    velocityRef.current.reset(progressRef.current, performance.now());
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
  }

  function onSliderPointerMove(e: PointerEvent<HTMLDivElement>) {
    const drag = sliderDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || dissolvingRef.current) return;
    e.stopPropagation();
    const dxFromStart = e.clientX - drag.startX;
    if (Math.abs(dxFromStart) > 4) drag.moved = true;

    if (drag.direction === "pending") {
      if (Math.abs(dxFromStart) < DIRECTION_LOCK_PX) return;
      const chosen: WipeDirection = dxFromStart >= 0 ? "ltr" : "rtl";
      drag.direction = chosen;
      drag.travel = Math.max(
        MIN_DYNAMIC_TRAVEL_PX,
        chosen === "ltr"
          ? drag.rightOriginX - drag.anchorX
          : drag.anchorX - drag.leftOriginX,
      );
      updateDirection(chosen);
    }

    const signedDelta =
      drag.direction === "ltr"
        ? e.clientX - drag.anchorX
        : drag.anchorX - e.clientX;
    const next = clamp01(signedDelta / drag.travel);
    syncVisuals(next, drag.direction);
    velocityRef.current.push(next, performance.now());

    if (next >= COMPLETE_THRESHOLD) {
      finishSlideReveal();
    }
  }

  function finishSliderPointer(e: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const drag = sliderDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    sliderDragRef.current = null;
    setDragging(false);

    if (cancelled) {
      animateTo(0, 0, false);
      return;
    }

    const velocity = velocityRef.current.velocity(performance.now());
    if (!drag.moved && progressRef.current < 0.08) {
      // Gentle physical nudge in the active handle's direction when tapped without dragging.
      const nudgeDir: WipeDirection =
        drag.direction === "rtl" ? "rtl" : "ltr";
      updateDirection(nudgeDir);
      animateTo(0, 2.6, false, NUDGE_SPRING);
      return;
    }

    if (shouldCommitReveal(progressRef.current, velocity)) {
      animateTo(1, Math.max(0, velocity), true);
    } else {
      animateTo(0, Math.min(0, velocity), false);
    }
  }

  function onSliderKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (dissolvingRef.current) return;
    const current = progressRef.current;
    let dir = directionRef.current;
    let next: number | null = null;

    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      if (current <= 0.001) {
        dir = "ltr";
        next = clamp01(KEY_STEP);
      } else {
        next = clamp01(current + (dir === "ltr" ? KEY_STEP : -KEY_STEP));
      }
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      if (current <= 0.001) {
        dir = "rtl";
        next = clamp01(KEY_STEP);
      } else {
        next = clamp01(current + (dir === "rtl" ? KEY_STEP : -KEY_STEP));
      }
    } else if (e.key === "PageUp") {
      if (current <= 0.001) dir = "ltr";
      next = clamp01(current + KEY_PAGE_STEP);
    } else if (e.key === "PageDown") {
      if (current <= 0.001) {
        dir = "rtl";
        next = clamp01(KEY_PAGE_STEP);
      } else {
        next = clamp01(current - KEY_PAGE_STEP);
      }
    } else if (e.key === "End" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      animateTo(1, 0, true);
      return;
    } else if (e.key === "Home" || e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      animateTo(0, 0, false);
      return;
    }

    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    stopSpring();
    if (next <= 0.001) {
      updateDirection("ltr");
      syncVisuals(0, "ltr");
      return;
    }
    updateDirection(dir);
    syncVisuals(next, dir);
    if (next >= COMPLETE_THRESHOLD) {
      finishSlideReveal();
    }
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
                ref={fallbackRef}
                aria-hidden="true"
                className={cx(
                  "pointer-events-none absolute inset-0 bg-[#15120f]/25 backdrop-blur-md",
                  dissolving &&
                    "transition-opacity duration-300 motion-reduce:duration-200 opacity-0",
                )}
              />
              <div
                ref={fallbackSeamRef}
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
            onPointerDown={onVeilPointerDown}
            onPointerMove={onVeilPointerMove}
            onPointerUp={(e) => finishVeilPointer(e, false)}
            onPointerCancel={(e) => finishVeilPointer(e, true)}
            onTouchMove={(e) => {
              if (pressRef.current?.sliding) e.stopPropagation();
            }}
            onClick={startTapReveal}
            aria-label={
              kind === "video" ? "Reveal hidden video" : "Reveal hidden image"
            }
            title={compact ? "Tap to reveal" : "Tap or slide from either side to reveal"}
            className={cx(
              "group/veil absolute inset-0 z-10 grid cursor-pointer place-items-center bg-transparent focus:outline-none",
              !compact && "touch-pan-y",
              dragging && "cursor-grabbing",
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
                ref={sliderRef}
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
                onPointerDown={onSliderPointerDown}
                onPointerMove={onSliderPointerMove}
                onPointerUp={(e) => finishSliderPointer(e, false)}
                onPointerCancel={(e) => finishSliderPointer(e, true)}
                onTouchStart={stopTouchPropagation}
                onTouchMove={stopTouchPropagation}
                onTouchEnd={stopTouchPropagation}
                onKeyDown={onSliderKeyDown}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
                className={cx(
                  "pointer-events-auto relative flex h-10 w-[min(236px,calc(100%-0.5rem))] min-w-[100px] cursor-grab items-center justify-between overflow-hidden rounded-full border border-white/30 bg-[#15120f]/90 p-1 text-white shadow-soft backdrop-blur-md select-none touch-none transition-[opacity,transform,border-color] duration-150",
                  "hover:border-white/45 focus:outline-none focus-visible:shadow-[0_0_0_2px_#15120f,0_0_0_4px_#fff,0_0_0_6px_#15120f]",
                  dragging && "cursor-grabbing border-white/55",
                  dissolving && "pointer-events-none scale-95 opacity-0",
                )}
              >
                <span
                  ref={fillRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-1 top-1 w-8 rounded-full bg-white/20 opacity-0"
                />

                <span
                  ref={leftThumbRef}
                  aria-hidden="true"
                  className="pointer-events-none relative z-10 grid size-8 shrink-0 place-items-center will-change-transform"
                >
                  <span
                    className={cx(
                      "grid size-8 place-items-center rounded-full transition-[transform,background-color,color] duration-150",
                      direction === "rtl"
                        ? "bg-white/15 text-white/80"
                        : "bg-white text-[#15120f] shadow-[0_1px_4px_rgba(0,0,0,0.4)]",
                      dragging && direction === "ltr" && "scale-105",
                    )}
                  >
                    <ChevronRightIcon width={16} height={16} strokeWidth={2.2} />
                  </span>
                </span>

                <span
                  ref={labelRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 px-10 text-xs font-medium tracking-[0.01em] text-white/95"
                >
                  <SparklesIcon width={13} height={13} className="shrink-0 opacity-85" />
                  <span className="truncate">Slide to reveal</span>
                </span>

                <span
                  ref={rightThumbRef}
                  aria-hidden="true"
                  className="pointer-events-none relative z-10 grid size-8 shrink-0 place-items-center will-change-transform"
                >
                  <span
                    className={cx(
                      "grid size-8 place-items-center rounded-full transition-[transform,background-color,color] duration-150",
                      direction === "rtl"
                        ? "bg-white text-[#15120f] shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
                        : "bg-white/15 text-white/80",
                      dragging && direction === "rtl" && "scale-105",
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
