import { useMediaStats } from "../hooks/useMediaStats";

const count = (n: number, noun: string) => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

export function MediaTotals() {
  const { data } = useMediaStats();
  const parts = [data?.images && count(data.images, "photo"), data?.videos && count(data.videos, "video")].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <p title="Created in all your chats, including files that have expired" className="px-2.5 text-[12px] text-muted max-[720px]:px-2 max-[720px]:py-1.5">
      {parts.join(" · ")}
    </p>
  );
}
