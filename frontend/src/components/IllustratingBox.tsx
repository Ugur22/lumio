import { useState } from "react";
import { useElapsed } from "../hooks/useElapsed";
import { DrawingScene } from "./DrawingScene";

export function IllustratingBox({ label = "Illustrating", ratio = "1 / 1" }: { label?: string; ratio?: string }) {
  const [startedAt] = useState(() => Date.now());
  const seconds = Math.floor(useElapsed(startedAt) / 1000);
  return (
    <figure className="my-4 max-w-[62ch]">
      {/* Same box as AttachedImage's img cap (h-48, sm:h-56, the shape asked for) so the swap does not shift the page. */}
      <div
        role="status"
        aria-label={label}
        style={{ aspectRatio: ratio }}
        className="relative h-48 max-w-full overflow-hidden rounded-xl border border-border bg-surface text-muted sm:h-56"
      >
        <DrawingScene stroke={0.9} />
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-surface via-surface/90 to-transparent px-2.5 pb-2 pt-7 text-[13px] leading-tight">
          <p className="font-medium text-text">{label}</p>
          <p className="tabular-nums">{seconds} s</p>
        </div>
      </div>
    </figure>
  );
}
