import { useEffect, useState, type ReactNode } from "react";
import { useElapsed } from "../../hooks/useElapsed";
import { ImageIcon, SpinnerIcon } from "../icons";

const SLOW_MS = 8000;

interface Props {
  title: string;
  detail: string;
  // Replaces `detail` when the wait gets long.
  slow?: string;
  onStatus?: (status: string) => void;
  children: ReactNode;
}

export function Loading({ title, detail, slow, onStatus, children }: Props) {
  const [startedAt] = useState(() => Date.now());
  const elapsed = useElapsed(startedAt);
  const line = slow && elapsed >= SLOW_MS ? slow : detail;
  useEffect(() => {
    onStatus?.(`${title}. ${line}`);
    return () => onStatus?.("");
  }, [title, line, onStatus]);
  return (
    <>
      <div className="flex items-start gap-2.5">
        <SpinnerIcon width={16} height={16} className="mt-0.5 shrink-0 text-accent motion-safe:animate-spin" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold leading-tight">{title}</p>
          <p className="mt-0.5 text-[13px] text-muted">{line}</p>
        </div>
        <span aria-hidden="true" className="shrink-0 text-[13px] tabular-nums text-muted">{Math.floor(elapsed / 1000)} s</span>
      </div>
      {children}
    </>
  );
}

const bar = "rounded bg-bubble motion-safe:animate-pulse";

export function OptionsSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex h-[60px] items-center gap-2.5 rounded-xl border border-border px-3">
            <div className={`size-4 shrink-0 rounded-full ${bar}`} />
            <div className="flex-1 space-y-2">
              <div className={`h-2.5 w-1/2 ${bar}`} />
              <div className={`h-2 w-3/4 ${bar}`} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex h-[44px] items-center rounded-xl border border-border px-3">
        <div className={`h-2.5 w-1/3 ${bar}`} />
      </div>
      <div className="h-[44px]" />
    </div>
  );
}

export function TextSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className="space-y-2.5 rounded-xl border border-border px-3 py-4">
        <div className={`h-2.5 w-11/12 ${bar}`} />
        <div className={`h-2.5 w-2/3 ${bar}`} />
      </div>
      <div className={`mt-5 h-[44px] w-36 rounded-xl ${bar}`} />
    </div>
  );
}

export function PictureFrame({ ratio }: { ratio: string }) {
  return (
    <div aria-hidden="true" data-testid="picture-frame" style={{ aspectRatio: ratio }} className="relative grid w-full place-items-center overflow-hidden rounded-lg bg-bubble text-muted">
      <span className="pointer-events-none absolute inset-0 hidden bg-[linear-gradient(100deg,transparent_30%,color-mix(in_srgb,var(--surface)_80%,transparent)_50%,transparent_70%)] motion-safe:block motion-safe:animate-shimmer" />
      <ImageIcon size={32} />
    </div>
  );
}
