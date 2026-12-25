import { SparklesIcon } from "./icons";

export function IllustratingBox({ label = "Illustrating", ratio = "1 / 1" }: { label?: string; ratio?: string }) {
  return (
    <figure className="my-4 max-w-[62ch]">
      {/* Same box as AttachedImage's img cap (h-48, sm:h-56, the shape asked for) so the swap does not shift the page. */}
      <div
        role="status"
        aria-label={label}
        style={{ aspectRatio: ratio }}
        className="relative flex h-48 max-w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-border bg-bubble text-sm text-muted sm:h-56"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden bg-[linear-gradient(100deg,transparent_30%,color-mix(in_srgb,var(--accent)_14%,transparent)_50%,transparent_70%)] motion-safe:block motion-safe:animate-shimmer"
        />
        <SparklesIcon aria-hidden="true" className="motion-safe:animate-sketch-pulse" />
        <span aria-hidden="true">{label}…</span>
      </div>
    </figure>
  );
}
