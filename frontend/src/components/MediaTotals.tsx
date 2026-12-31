import { useMediaStats } from "../hooks/useMediaStats";
import { focusRing } from "./ui";

const count = (n: number, noun: string) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

export function MediaTotals({ onOpen }: { onOpen?: () => void }) {
  const { data } = useMediaStats();
  const parts = [data?.images && count(data.images, "photo"), data?.videos && count(data.videos, "video")].filter(Boolean);
  if (parts.length === 0) return null;
  const label = parts.join(" · ");
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        title="Open gallery of all images and videos"
        className={`w-full rounded-lg px-2.5 py-1 text-left text-[12px] text-muted transition-colors hover:bg-bubble hover:text-text max-[720px]:min-h-11 max-[720px]:px-2 max-[720px]:py-1.5 ${focusRing}`}
      >
        {label}
      </button>
    );
  }
  return (
    <p title="Created in all your chats, including files that have expired" className="px-2.5 text-[12px] text-muted max-[720px]:px-2 max-[720px]:py-1.5">
      {label}
    </p>
  );
}
