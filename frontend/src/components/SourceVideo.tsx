import { videoUrl } from "../api";

export function SourceVideo({ chatId, ids }: { chatId: string; ids: string[] }) {
  if (ids.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((srcId, i) => (
        <video
          key={srcId}
          controls
          playsInline
          muted
          preload="metadata"
          aria-label={ids.length === 1 ? "Reference video" : `Reference video ${i + 1}`}
          src={videoUrl(chatId, srcId)}
          className="h-24 max-w-44 rounded-lg border border-border bg-black object-cover"
        />
      ))}
    </div>
  );
}
