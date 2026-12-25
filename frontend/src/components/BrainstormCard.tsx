import { useEffect, useRef, useState, type FormEvent } from "react";
import { useProposalActions } from "../hooks/useProposalActions";
import { useProposals } from "../store/proposals";
import type { Brainstorm, BrainstormStep } from "../types";
import { Button, TextInput } from "./ui";

const choice = "min-h-[60px] rounded-xl border px-3.5 py-2 text-left disabled:opacity-60";
const NOTHING_ELSE = "Nothing else";

const shuffled = <T,>(items: T[]): T[] => items.map((item) => ({ item, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ item }) => item);

interface QuestionProps {
  step: BrainstormStep;
  position: number;
  disabled: boolean;
  canFinish: boolean;
  focus: boolean;
  onAnswer: (answers: string[]) => void;
  onFinish: (answers: string[]) => void;
  onKeep?: () => void;
}

function Question({ step, position, disabled, canFinish, focus, onAnswer, onFinish, onKeep }: QuestionProps) {
  const [picked, setPicked] = useState(step.answers.filter((a) => a !== NOTHING_ELSE));
  const [own, setOwn] = useState("");
  const typed = own.trim();
  const added = picked.filter((p) => !step.options.some((o) => o.label === p)).map((label) => ({ label, hint: "Your own idea" }));
  const unsent = [...picked, ...(typed && !picked.includes(typed) ? [typed] : [])];
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus({ preventScroll: true });
  }, [focus]);

  function toggle(label: string) {
    if (!step.multi) return onKeep && picked.includes(label) ? onKeep() : onAnswer([label]);
    setPicked((now) => (now.includes(label) ? now.filter((p) => p !== label) : [...now, label]));
  }

  function useOwn(e: FormEvent) {
    e.preventDefault();
    if (!typed || disabled) return;
    if (!step.multi) return onAnswer([typed]);
    setPicked(unsent);
    setOwn("");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 ref={heading} tabIndex={-1} className="text-lg outline-none font-semibold leading-tight">{step.question}</h3>
        <span className="text-[13px] text-muted">Question {position}{step.multi && ", pick any"}</span>
      </div>
      <div role="group" aria-label={step.question} className="grid gap-2.5 sm:grid-cols-2">
        {[...step.options, ...added].map(({ label, hint }) => (
          <Button key={label} variant="bare" disabled={disabled} aria-pressed={picked.includes(label)} onClick={() => toggle(label)}
            className={`${choice} ${picked.includes(label) ? "border-accent bg-[color-mix(in_srgb,var(--accent)_15%,transparent)]" : "border-border bg-surface enabled:hover:border-accent"}`}>
            <span className="block font-semibold">{label}</span>
            {hint && <span className="block text-[13px] text-muted">{hint}</span>}
          </Button>
        ))}
      </div>
      <form onSubmit={useOwn} className="flex gap-2.5">
        <TextInput aria-label="Your own answer" placeholder="Something else…" maxLength={300} value={own} disabled={disabled}
          onChange={(e) => setOwn(e.target.value)} className="min-h-[44px] min-w-0 flex-1" />
        <Button type="submit" variant="secondary" disabled={disabled || !typed}>{step.multi ? "Add" : "Use this"}</Button>
      </form>
      <div className="flex flex-wrap items-center gap-2.5">
        {step.multi && (
          <Button variant="primary" className="min-h-[44px]" disabled={disabled}
            onClick={() => onAnswer(unsent.length ? unsent : [NOTHING_ELSE])}>
            {unsent.length ? "Next" : NOTHING_ELSE}
          </Button>
        )}
        <Button variant="secondary" className="min-h-[44px]" disabled={disabled}
          onClick={() => onAnswer(shuffled(step.options).slice(0, step.multi ? 2 : 1).map((o) => o.label))}>You choose</Button>
        {onKeep && <Button className="min-h-[44px]" disabled={disabled} onClick={onKeep}>Keep my answer</Button>}
        {canFinish && (
          <Button variant="bare" className="ml-auto min-h-[44px] rounded font-medium text-accent underline underline-offset-4 disabled:opacity-50"
            disabled={disabled} onClick={() => onFinish(step.multi ? unsent : typed ? [typed] : [])}>That’s enough, describe it</Button>
        )}
      </div>
    </div>
  );
}

export function BrainstormCard({ chatId, seq, storm }: { chatId: string; seq: number; storm: Brainstorm }) {
  const { busy, brainstorm } = useProposalActions(chatId);
  const working = useProposals((s) => Boolean(s.working[storm.id]));
  const error = useProposals((s) => s.errors[storm.id]);
  const [editing, setEditing] = useState<number | null>(null);
  const [acted, setActed] = useState(false);
  const card = useRef<HTMLElement>(null);
  const current = editing ?? storm.steps.findIndex((s) => s.answers.length === 0);
  const step = storm.steps[current];
  const answered = storm.steps.map((s, i) => ({ ...s, i })).filter((s) => s.answers.length > 0 && s.i !== current);
  const stuck = !step && !working && (storm.description_due || !storm.offer_id);

  function edit(index: number | null) {
    setEditing(index);
    setActed(true);
    if (index === null) card.current?.focus({ preventScroll: true });
  }
  function send(body: Parameters<typeof brainstorm>[2]) {
    edit(null);
    void brainstorm(seq, storm.id, body);
  }

  return (
    <section ref={card} tabIndex={-1} aria-label="Picture brainstorm" className="outline-none my-4 max-w-[62ch] space-y-4 rounded-2xl border border-border bg-surface p-4 text-sm shadow-soft [overflow-wrap:anywhere] sm:p-5">
      {answered.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {answered.map((s) => (
            <Button key={s.i} variant="bare" disabled={busy} onClick={() => edit(s.i)} aria-label={`Change ${s.topic}: ${s.answers.join(", ")}`}
              className="min-h-[44px] rounded-lg border border-border bg-bg px-3 py-1.5 text-left enabled:hover:border-accent disabled:opacity-60">
              <span className="text-muted">{s.topic}:</span> {s.answers.join(", ")}
            </Button>
          ))}
        </div>
      )}
      {step && !working && (
        <Question key={`${current}:${step.question}`} step={step} position={current + 1} disabled={busy} canFinish={answered.length > 0} focus={acted}
          onAnswer={(answers) => send({ step: current, answers })}
          onFinish={(answers) => send(answers.length ? { step: current, answers, finish: true } : { finish: true })}
          onKeep={editing === null ? undefined : () => edit(null)} />
      )}
      {/* Always there: screen readers only announce text that appears inside an existing status. */}
      <p role="status" className={working ? "text-muted motion-safe:animate-pulse" : "sr-only"}>{working ? "Thinking about your picture…" : ""}</p>
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
      {stuck && (
        <div className="flex flex-wrap items-center gap-3">
          {!error && <p className="text-muted">The next step did not come through.</p>}
          <Button variant="secondary" disabled={busy} onClick={() => send({})}>Try again</Button>
        </div>
      )}
    </section>
  );
}
