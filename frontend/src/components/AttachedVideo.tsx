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
      <SpoilerVeil mediaId={video.id} kind="video" className="block w-full">
        <video
          controls
          playsInline
          preload="metadata"
          aria-label={label}
          src={video.url}
          onError={() => setExpired(true)}
          style={{ aspectRatio: videoAspectOf(video.ratio) }}
          className="max-h-96 w-full max-w-full rounded-xl border border-border bg-black shadow-soft"
        />
      </SpoilerVeil>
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
