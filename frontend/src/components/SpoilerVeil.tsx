import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createVeilScene, type VeilScene } from "../lib/veil/scene";
import { useIsMediaVeiled, useSpoilers } from "../store/spoilers";
import { SparklesIcon } from "./icons";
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
  // Compact mode fits tight square gallery tiles without text labels.
  compact?: boolean;
  className?: string;
  children: ReactNode;
}

const CROSSFADE_SECONDS = 0.18;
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
  // The canvas covers the picture by itself; before that (still loading, unreadable) a plain blur does.
  const [covered, setCovered] = useState(false);
  // Stays wrapped after the reveal: dropping the wrapper would remount the video and flash it black.
  const [wrappedId, setWrappedId] = useState(veiled ? mediaId : undefined);
  if (veiled && wrappedId !== mediaId) setWrappedId(mediaId);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<VeilScene | null>(null);
  const dissolvingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const pressRef = useRef<{ x: number; y: number } | null>(null);

  const active = Boolean(mediaId) && (veiled || dissolving);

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
    return () => {
      scene?.destroy();
      sceneRef.current = null;
      setCovered(false);
    };
  }, [active, compact, mediaId]);

  if (!mediaId || (!active && wrappedId !== mediaId)) {
    return <>{children}</>;
  }

  function startReveal(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    e.preventDefault();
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

  const pill = cx(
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
          dissolving &&
            "transition-[filter] duration-500 motion-reduce:duration-200",
        )}
        style={
          active && !covered
            ? { filter: dissolving ? "blur(0px)" : "blur(12px)" }
            : undefined
        }
      >
        {children}
      </div>

      {active && (
        <>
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
            onPointerDown={(e: PointerEvent) => {
              pressRef.current = { x: e.clientX, y: e.clientY };
            }}
            onClick={startReveal}
            aria-label={
              kind === "video" ? "Reveal hidden video" : "Reveal hidden image"
            }
            title="Tap to reveal"
            className={cx(
              "group/veil absolute inset-0 z-10 grid cursor-pointer place-items-center bg-transparent focus:outline-none",
              dissolving && "pointer-events-none",
            )}
          >
            {compact ? (
              <span
                className={cx(
                  "grid size-9 place-items-center rounded-full",
                  pill,
                )}
              >
                <SparklesIcon width={15} height={15} />
              </span>
            ) : (
              <span
                className={cx(
                  "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium tracking-[0.01em]",
                  pill,
                )}
              >
                <SparklesIcon width={14} height={14} />
                Tap to reveal
              </span>
            )}
          </button>
        </>
      )}
      <span role="status" className="sr-only">
        {active ? "" : kind === "video" ? "Video revealed" : "Image revealed"}
      </span>
    </div>
  );
}
