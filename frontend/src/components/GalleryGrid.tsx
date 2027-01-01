import type { useMediaLibrary } from "../hooks/useMediaLibrary";
import { Button, cx, focusRing } from "./ui";

interface SegmentsProps<T extends string> {
  label: string;
  options: readonly { id: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}

export function GallerySegments<T extends string>({ label, options, value, onChange }: SegmentsProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-grid auto-cols-fr grid-flow-col rounded-xl border border-border bg-bg p-0.5 max-[720px]:w-full"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={cx(
            "min-h-8 rounded-lg px-3 py-1 text-xs font-medium transition-colors max-[720px]:min-h-10",
            focusRing,
            value === option.id ? "bg-surface text-accent shadow-soft" : "text-muted hover:text-text",
          )}
        >
          {option.label}
          {option.count !== undefined && (
            <>
              {" "}
              <span className="tabular-nums opacity-75">{option.count}</span>
            </>
          )}
        </button>
      ))}
    </div>
  );
}

export function GallerySkeletonTiles() {
  return Array.from({ length: 10 }, (_, i) => (
    <div
      key={i}
      aria-hidden="true"
      className="aspect-square animate-pulse rounded-xl border border-border/60 bg-bubble/60 motion-reduce:animate-none"
    />
  ));
}

interface LoadMoreProps {
  library: ReturnType<typeof useMediaLibrary>;
  className: string;
}

export function GalleryLoadMore({ library, className }: LoadMoreProps) {
  if (!library.hasMore) return null;
  const remaining = Math.max(0, library.total - library.items.length);
  return (
    <div className={cx("flex justify-center", className)}>
      <Button
        variant="secondary"
        type="button"
        loading={library.isFetchingNextPage}
        onClick={() => void library.loadMore()}
        className="min-h-10 px-5"
      >
        Load more{remaining > 0 ? ` (${remaining} remaining)` : ""}
      </Button>
    </div>
  );
}
