import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import type { VeilScene, WipeDirection } from "../lib/veil/scene";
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
  anchorX: number;
  travel: number;
  leftOriginX: number;
  rightOriginX: number;
  fullTravel: number;
}

export interface VeilPress {
  pointerId: number;
  x: number;
  y: number;
  sliding: boolean;
  direction: WipeDirection;
  startProgress: number;
  width: number;
}

interface Options {
  active: boolean;
  compact: boolean;
  covered: boolean;
  mediaId?: string;
  reducedMotion: () => boolean;
  dissolvingRef: RefObject<boolean>;
  containerRef: RefObject<HTMLDivElement | null>;
  sceneRef: RefObject<VeilScene | null>;
  onComplete: () => void;
}

export function useVeilSlider({
  active,
  compact,
  covered,
  mediaId,
  reducedMotion,
  dissolvingRef,
  containerRef,
  sceneRef,
  onComplete,
}: Options) {
  const [dragging, setDragging] = useState(false);
  const [direction, setDirection] = useState<WipeDirection>("ltr");

  const fallbackRef = useRef<HTMLDivElement>(null);
  const fallbackSeamRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const leftThumbRef = useRef<HTMLSpanElement>(null);
  const rightThumbRef = useRef<HTMLSpanElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  const springRafRef = useRef<number>(0);
  const progressRef = useRef(0);
  const directionRef = useRef<WipeDirection>("ltr");
  const velocityRef = useRef(new VelocityTracker());
  const sliderDragRef = useRef<SliderDrag | null>(null);
  const pressRef = useRef<VeilPress | null>(null);
  const suppressClickRef = useRef(false);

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
        fallback.style.clipPath =
          p <= 0 ? "" : dir === "ltr" ? `inset(0 0 0 ${p * 100}%)` : `inset(0 ${p * 100}% 0 0)`;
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
        fill.style.left = dir === "ltr" ? `${TRACK_PADDING}px` : "";
        fill.style.right = dir === "rtl" ? `${TRACK_PADDING}px` : "";
        fill.style.width = `${Math.round(thumbWidth + offset)}px`;
        fill.style.opacity = String(p > 0.005 ? Math.min(1, p * 4) : 0);
      }

      const label = labelRef.current;
      if (label) {
        label.style.opacity = String(Math.max(0, 1 - p * 2.6));
      }
    },
    [measureTravel, sceneRef],
  );

  const commitSlide = useCallback(() => {
    stopSpring();
    sliderDragRef.current = null;
    pressRef.current = null;
    setDragging(false);
    syncVisuals(1, directionRef.current);
    onComplete();
  }, [onComplete, stopSpring, syncVisuals]);

  const animateTo = useCallback(
    (
      target: number,
      initialVelocity: number,
      commitOnRest: boolean,
      config: SpringConfig = SLIDER_SPRING,
    ) => {
      stopSpring();
      const activeDir = directionRef.current;
      if (reducedMotion()) {
        syncVisuals(target, activeDir);
        if (target === 0) updateDirection("ltr");
        if (commitOnRest) commitSlide();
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
          commitSlide();
          return;
        }
        if (isSpringSettled(state, target)) {
          springRafRef.current = 0;
          syncVisuals(target, activeDir);
          if (target === 0) updateDirection("ltr");
          if (commitOnRest) commitSlide();
          return;
        }
        springRafRef.current = requestAnimationFrame(tick);
      };

      springRafRef.current = requestAnimationFrame(tick);
    },
    [commitSlide, reducedMotion, stopSpring, syncVisuals, updateDirection],
  );

  useEffect(() => {
    return () => {
      stopSpring();
      sliderDragRef.current = null;
      pressRef.current = null;
      progressRef.current = 0;
      directionRef.current = "ltr";
      setDirection("ltr");
      setDragging(false);
    };
  }, [mediaId, stopSpring]);

  useEffect(() => {
    if (!active) return;
    syncVisuals(progressRef.current, directionRef.current);
    const slider = sliderRef.current;
    if (!slider || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => syncVisuals(progressRef.current, directionRef.current));
    ro.observe(slider);
    return () => ro.disconnect();
  }, [active, covered, compact, syncVisuals]);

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
      commitSlide();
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

    const trackRect = sliderRef.current?.getBoundingClientRect();
    const thumbRect = leftThumbRef.current?.getBoundingClientRect();
    const thumbWidth = thumbRect && thumbRect.width > 0 ? thumbRect.width : DEFAULT_THUMB_PX;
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
      dragDir = directionRef.current;
      const thumbCenter =
        dragDir === "ltr"
          ? leftOriginX + progressRef.current * fullTravel
          : rightOriginX - progressRef.current * fullTravel;
      const onThumb = Math.abs(e.clientX - thumbCenter) <= edgeHit;
      const grabOffset = onThumb ? e.clientX - thumbCenter : 0;
      anchorX = (dragDir === "ltr" ? leftOriginX : rightOriginX) + grabOffset;
      if (!onThumb && trackRect && trackRect.width > 0) {
        const next = clamp01(
          dragDir === "ltr"
            ? (e.clientX - leftOriginX) / fullTravel
            : (rightOriginX - e.clientX) / fullTravel,
        );
        syncVisuals(next, dragDir);
      }
    } else if (e.clientX <= leftOriginX + edgeHit) {
      dragDir = "ltr";
      updateDirection("ltr");
      anchorX = e.clientX;
      travel = Math.max(MIN_DYNAMIC_TRAVEL_PX, Math.min(fullTravel, rightOriginX - anchorX));
      syncVisuals(0, "ltr");
    } else if (e.clientX >= rightOriginX - edgeHit) {
      dragDir = "rtl";
      updateDirection("rtl");
      anchorX = e.clientX;
      travel = Math.max(MIN_DYNAMIC_TRAVEL_PX, Math.min(fullTravel, anchorX - leftOriginX));
      syncVisuals(0, "rtl");
    } else {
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
        chosen === "ltr" ? drag.rightOriginX - drag.anchorX : drag.anchorX - drag.leftOriginX,
      );
      updateDirection(chosen);
    }

    const signedDelta = drag.direction === "ltr" ? e.clientX - drag.anchorX : drag.anchorX - e.clientX;
    const next = clamp01(signedDelta / drag.travel);
    syncVisuals(next, drag.direction);
    velocityRef.current.push(next, performance.now());

    if (next >= COMPLETE_THRESHOLD) commitSlide();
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
      const nudgeDir: WipeDirection = drag.direction === "rtl" ? "rtl" : "ltr";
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
    if (next >= COMPLETE_THRESHOLD) commitSlide();
  }

  return {
    dragging,
    direction,
    fallbackRef,
    fallbackSeamRef,
    sliderRef,
    leftThumbRef,
    rightThumbRef,
    fillRef,
    labelRef,
    progressRef,
    directionRef,
    pressRef,
    suppressClickRef,
    stopSpring,
    onVeilPointerDown,
    onVeilPointerMove,
    finishVeilPointer,
    onSliderPointerDown,
    onSliderPointerMove,
    finishSliderPointer,
    onSliderKeyDown,
  };
}
