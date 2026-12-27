import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useIsMediaVeiled, useSpoilers } from "../store/spoilers";
import { SparklesIcon } from "./icons";
import { cx, focusRing } from "./ui/styles";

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

interface Particle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  speed: number;
  baseAlpha: number;
  life: number;
  decay: number;
}

const DISSOLVE_MS = 420;

function seedParticles(width: number, height: number): Particle[] {
  const area = Math.max(1, width * height);
  const count = Math.max(48, Math.min(240, Math.round(area / 420)));
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    particles.push({
      x: Math.random() * width,
      y: Math.random() * height,
      r: Math.random() * 1.35 + 0.65,
      vx: (Math.random() - 0.5) * 0.24,
      vy: (Math.random() - 0.5) * 0.24,
      phase: Math.random() * Math.PI * 2,
      speed: 0.025 + Math.random() * 0.04,
      baseAlpha: 0.35 + Math.random() * 0.55,
      life: 1,
      decay: 0.028 + Math.random() * 0.026,
    });
  }
  return particles;
}

export function SpoilerVeil({ mediaId, kind, compact = false, className, children }: Props) {
  const veiled = useIsMediaVeiled(mediaId);
  const [dissolving, setDissolving] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const particlesRef = useRef<Particle[]>([]);
  const burstRef = useRef(false);
  const dissolvingRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const active = veiled || dissolving;

  // If the user switches chats mid-dissolve, still commit the reveal so it stays unlocked.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      if (dissolvingRef.current && mediaId) {
        useSpoilers.getState().reveal(mediaId);
      }
    };
  }, [mediaId]);

  // Animate the Telegram-style twinkling dust field while veiled or dissolving.
  useEffect(() => {
    if (!active) return;
    const calm = prefersReducedMotion();
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext("2d");
    } catch {
      return;
    }
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let raf = 0;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!burstRef.current) {
        particlesRef.current = seedParticles(width, height);
      }
    };

    const drawFrame = () => {
      ctx.clearRect(0, 0, width, height);
      const list = particlesRef.current;
      const bursting = burstRef.current;
      let alive = 0;

      for (const p of list) {
        if (bursting) {
          if (p.life <= 0) continue;
          alive += 1;
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.97;
          p.vy *= 0.97;
          p.life -= p.decay;
          const alpha = Math.max(0, p.baseAlpha * p.life);
          ctx.fillStyle = `rgba(253, 251, 246, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r * (1 + (1 - p.life) * 0.4), 0, Math.PI * 2);
          ctx.fill();
        } else {
          p.phase += p.speed;
          p.x = (p.x + p.vx + width) % width;
          p.y = (p.y + p.vy + height) % height;
          const twinkle = 0.45 + 0.55 * Math.sin(p.phase);
          const alpha = p.baseAlpha * twinkle;
          ctx.fillStyle = `rgba(253, 251, 246, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!calm && (!bursting || alive > 0)) {
        raf = requestAnimationFrame(drawFrame);
      }
    };

    resize();
    drawFrame();

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(container);

    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
    };
  }, [active]);

  if (!active || !mediaId) {
    return <>{children}</>;
  }

  function startReveal(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    e.preventDefault();
    if (dissolvingRef.current || !mediaId) return;

    if (prefersReducedMotion()) {
      useSpoilers.getState().reveal(mediaId);
      return;
    }

    const rect = containerRef.current?.getBoundingClientRect();
    const ox = rect && e.clientX ? e.clientX - rect.left : (rect?.width ?? 100) / 2;
    const oy = rect && e.clientY ? e.clientY - rect.top : (rect?.height ?? 100) / 2;

    for (const p of particlesRef.current) {
      const dx = p.x - ox;
      const dy = p.y - oy;
      const dist = Math.hypot(dx, dy) || 1;
      const impulse = 1.4 + Math.random() * 2.8;
      p.vx = (dx / dist) * impulse + (Math.random() - 0.5) * 1.4;
      p.vy = (dy / dist) * impulse + (Math.random() - 0.5) * 1.4;
    }
    burstRef.current = true;
    dissolvingRef.current = true;
    setDissolving(true);

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      dissolvingRef.current = false;
      burstRef.current = false;
      useSpoilers.getState().reveal(mediaId);
      setDissolving(false);
    }, DISSOLVE_MS);
  }

  return (
    <div
      ref={containerRef}
      data-spoiler-state={dissolving ? "dissolving" : "veiled"}
      className={cx("relative overflow-hidden rounded-xl", compact ? "size-full rounded-lg" : "inline-block max-w-full", className)}
    >
      <div
        className={cx(
          compact ? "size-full" : "",
          "pointer-events-none select-none transition-[filter,transform] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
          dissolving ? "blur-0 scale-100 brightness-100" : "scale-[1.08] blur-[24px] brightness-[0.88]",
        )}
      >
        {children}
      </div>

      <div
        aria-hidden="true"
        className={cx(
          "pointer-events-none absolute inset-0 bg-[#181511]/20 transition-opacity duration-300",
          dissolving ? "opacity-0" : "opacity-100",
        )}
      />

      <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />

      {!dissolving && (
        <button
          type="button"
          onClick={startReveal}
          aria-label={kind === "video" ? "Reveal hidden video" : "Reveal hidden image"}
          title="Tap to reveal"
          className={cx(
            "group/veil absolute inset-0 z-10 grid cursor-pointer place-items-center bg-transparent",
            focusRing,
            "focus-visible:outline-offset-[-2px]",
          )}
        >
          {compact ? (
            <span className="grid size-9 place-items-center rounded-full border border-white/25 bg-black/45 text-white shadow-soft backdrop-blur-md transition-transform duration-150 group-hover/veil:scale-105 group-active/veil:scale-95">
              <SparklesIcon width={15} height={15} />
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/45 px-3.5 py-1.5 text-xs font-medium tracking-[0.01em] text-white shadow-soft backdrop-blur-md transition-transform duration-150 group-hover/veil:scale-105 group-active/veil:scale-95">
              <SparklesIcon width={14} height={14} />
              Tap to reveal
            </span>
          )}
        </button>
      )}
    </div>
  );
}
