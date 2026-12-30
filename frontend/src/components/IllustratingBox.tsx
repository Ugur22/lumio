import { useState } from "react";
import { useElapsed } from "../hooks/useElapsed";
import { DrawingScene } from "./DrawingScene";
import { FilmingScene, SourcePreviewScene } from "./FilmingScene";

export interface IllustratingBoxProps {
  kind?: "image" | "video";
  label?: string;
  ratio?: string;
  sourceUrl?: string;
  meta?: string;
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins}m ${String(rem).padStart(2, "0")}s`;
}

function stageHint(kind: "image" | "video", seconds: number, hasSource: boolean): string | null {
  if (kind === "video") {
    if (seconds < 12) return hasSource ? "Preparing first frame" : "Setting up the shot";
    if (seconds < 45) return "Rendering frames";
    if (seconds < 90) return "Refining motion — usually takes a minute";
    return "Still rendering — you can keep writing";
  }
  if (seconds >= 35) return "Taking a little longer than usual";
  if (seconds >= 15) return hasSource ? "Still refining…" : "Still painting…";
  return null;
}

export function IllustratingBox({
  kind = "image",
  label,
  ratio,
  sourceUrl,
  meta,
}: IllustratingBoxProps) {
  const [startedAt] = useState(() => Date.now());
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const seconds = Math.floor(useElapsed(startedAt) / 1000);

  const effectiveLabel = label ?? (kind === "video" ? "Generating video" : "Illustrating");
  const effectiveRatio = ratio ?? (kind === "video" ? "16 / 9" : "1 / 1");
  const showSource = Boolean(sourceUrl && failedUrl !== sourceUrl);
  const hint = stageHint(kind, seconds, showSource);
  const subtitle = hint && meta ? `${hint} · ${meta}` : (hint ?? meta);
  const frameHeightVar = kind === "video" ? "[--frame-h:24rem]" : "[--frame-h:12rem] sm:[--frame-h:14rem]";

  return (
    <figure className="media-enter my-4 max-w-[62ch]">
      {/* Artwork box matches AttachedImage (12/14rem) and AttachedVideo (24rem) height caps so finishing does not shift the page. */}
      <div role="status" aria-label={effectiveLabel} className={frameHeightVar}>
        <div
          aria-hidden="true"
          style={{ width: `min(100%, calc(var(--frame-h) * ${effectiveRatio}))`, aspectRatio: effectiveRatio }}
          className="relative overflow-hidden rounded-xl border border-border bg-surface text-muted shadow-soft"
        >
          {showSource && sourceUrl ? (
            <SourcePreviewScene src={sourceUrl} kind={kind} onError={() => setFailedUrl(sourceUrl)} />
          ) : kind === "video" ? (
            <FilmingScene />
          ) : (
            <DrawingScene stroke={0.9} />
          )}
        </div>
        <div
          aria-hidden="true"
          style={{ width: `min(100%, max(15rem, calc(var(--frame-h) * ${effectiveRatio})))` }}
          className="mt-2 flex items-baseline justify-between gap-3 text-[13px] leading-snug text-muted"
        >
          <div className="min-w-0">
            <p className="font-medium motion-safe:animate-sheen motion-safe:bg-[linear-gradient(90deg,var(--text)_0%,var(--text)_38%,var(--muted)_50%,var(--text)_62%,var(--text)_100%)] motion-safe:bg-[length:250%_100%] motion-safe:bg-clip-text motion-safe:text-transparent text-text">
              {effectiveLabel}
            </p>
            {subtitle && <p className="mt-0.5 truncate text-xs text-muted">{subtitle}</p>}
          </div>
          <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-muted">
            {formatElapsed(seconds)}
          </span>
        </div>
      </div>
    </figure>
  );
}
