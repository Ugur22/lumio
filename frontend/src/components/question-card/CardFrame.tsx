import type { ReactNode, Ref } from "react";
import { CheckIcon } from "../icons";

const STAGES = ["Questions", "Description", "Picture"];

function Mark({ done, current }: { done: boolean; current: boolean }) {
  if (done) {
    return (
      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded-full bg-accent text-on-accent">
        <CheckIcon size={11} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={`grid size-4 shrink-0 place-items-center rounded-full border-2 ${current ? "border-accent" : "border-border"}`}>
      {current && <span className="size-1.5 rounded-full bg-accent" />}
    </span>
  );
}

function Track({ stage }: { stage: number }) {
  return (
    <ol aria-label="Progress" className="flex items-center gap-2 text-[13px]">
      {STAGES.map((name, i) => (
        <li key={name} aria-current={i === stage ? "step" : undefined} className={`flex items-center gap-2 ${i ? "flex-1" : ""}`}>
          {i > 0 && <span aria-hidden="true" className={`h-px min-w-2 flex-1 ${i <= stage ? "bg-accent" : "bg-border"}`} />}
          <Mark done={i < stage} current={i === stage} />
          <span className={i === stage ? "font-semibold" : "text-muted"}>{name}</span>
          {i < stage && <span className="sr-only">done</span>}
        </li>
      ))}
    </ol>
  );
}

export function CardFrame({ cardRef, stage, status, children }: { cardRef?: Ref<HTMLElement>; stage: number; status: string; children: ReactNode }) {
  return (
    <section ref={cardRef} tabIndex={-1} aria-label="Picture brainstorm"
      className="my-4 flex max-w-[62ch] flex-col gap-3 rounded-2xl border border-border bg-surface p-4 text-sm shadow-soft outline-none [overflow-wrap:anywhere] sm:p-5">
      <Track stage={stage} />
      <p role="status" className="sr-only">{status}</p>
      {children}
    </section>
  );
}
