import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cx } from "./ui/styles";

interface Props {
  prompt?: string | null;
  meta?: string | null;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}

const ring = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white";
const toggle = `min-h-11 flex-none rounded-lg px-3 text-[14px] font-semibold text-white underline underline-offset-4 hover:bg-white/10 ${ring}`;

/** Two lines of the prompt under the picture; the full text opens as a scrolling panel over it, so the picture never shrinks. */
export function MediaCaption({ prompt, meta, expanded, onExpandedChange }: Props) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasExpanded = useRef(false);
  const [clamped, setClamped] = useState(false);

  useLayoutEffect(() => {
    const text = textRef.current;
    if (!text) return;
    const measure = () => setClamped(text.scrollHeight > text.clientHeight + 1);
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(text);
    return () => observer?.disconnect();
  }, [prompt]);

  useEffect(() => {
    if (expanded) panelRef.current?.focus();
    else if (wasExpanded.current) moreRef.current?.focus();
    wasExpanded.current = expanded;
  }, [expanded]);

  if (!prompt && !meta) return null;

  return (
    <div className="relative w-full max-w-[42rem]">
      <div className={cx("flex items-center gap-2", expanded && "invisible")}>
        <div className="min-w-0 flex-1 text-left">
          {prompt && (
            <p ref={textRef} className="line-clamp-2 text-[14px] leading-normal text-white/90">
              {prompt}
            </p>
          )}
          {meta && <p className={cx("text-[13px] leading-normal text-white/75", prompt && "mt-0.5")}>{meta}</p>}
        </div>
        {prompt && clamped && (
          <button ref={moreRef} type="button" aria-expanded={expanded} aria-label="Show full prompt" onClick={() => onExpandedChange(true)} className={toggle}>
            More
          </button>
        )}
      </div>

      {prompt && expanded && (
        <div className="absolute inset-x-0 bottom-0 flex max-h-[min(60dvh,28rem)] flex-col rounded-xl border border-white/20 bg-[#1f1b16] shadow-lift">
          <div className="flex items-center justify-between gap-2 border-b border-white/15 py-1 pl-4 pr-1.5">
            <h2 className="text-[14px] font-semibold text-white">Prompt</h2>
            <button type="button" aria-label="Show less of the prompt" onClick={() => onExpandedChange(false)} className={toggle}>
              Less
            </button>
          </div>
          <div
            ref={panelRef}
            tabIndex={0}
            role="region"
            aria-label="Full prompt"
            className={`min-h-0 select-text overflow-y-auto overscroll-contain rounded-b-xl px-4 py-3 text-left ${ring}`}
          >
            <p className="max-w-[65ch] whitespace-pre-wrap break-words text-[16px] leading-relaxed text-white/90">{prompt}</p>
            {meta && <p className="mt-3 text-[13px] text-white/75">{meta}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
