import { useState } from "react";
import type { VideoItem } from "../lib/illustrations";
import { videoAspectOf, videoModelName } from "../lib/videos";
import { SpoilerVeil } from "./SpoilerVeil";

interface Props {
  video: VideoItem;
  label: string;
}

export function AttachedVideo({ video, label }: Props) {
  const [expired, setExpired] = useState(false);
  // The file's own shape wins once it is known; the requested ratio can differ from what the provider made.
  const [fileAspect, setFileAspect] = useState<string | null>(null);
  const aspect = fileAspect ?? videoAspectOf(video.ratio);

  if (expired) {
    return (
      <span className="grid h-32 w-56 place-items-center rounded-xl border border-dashed border-border px-3 text-center text-[12px] text-muted">
        Video no longer stored
      </span>
    );
  }

  const meta = [
    video.model ? videoModelName(video.model) : null,
    video.resolution,
    video.ratio,
    video.duration ? `${video.duration}s` : null,
    video.audio === false ? "Silent" : "Audio",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-1.5">
      {/* As wide as the picture at its full height (24rem), so no black bars show beside a tall or square video. */}
      <div style={{ width: `min(100%, calc(24rem * ${aspect}))` }}>
        <SpoilerVeil mediaId={video.id} kind="video" className="block w-full">
          <video
            controls
            playsInline
            preload="metadata"
            aria-label={label}
            src={video.url}
            onError={() => setExpired(true)}
            onLoadedMetadata={(e) => {
              const { videoWidth, videoHeight } = e.currentTarget;
              if (videoWidth && videoHeight) setFileAspect(`${videoWidth} / ${videoHeight}`);
            }}
            style={{ aspectRatio: aspect }}
            className="block w-full rounded-xl border border-border bg-black shadow-soft"
          />
        </SpoilerVeil>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>{meta}</span>
        <a
          href={video.url}
          download={`${video.id}.mp4`}
          className="text-accent underline underline-offset-2 hover:brightness-90"
        >
          Download MP4
        </a>
      </div>
    </div>
  );
}
