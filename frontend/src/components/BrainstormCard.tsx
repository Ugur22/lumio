import { useEffect, useRef, useState, type FormEvent } from "react";
import { useProposalActions } from "../hooks/useProposalActions";
import { useProposals } from "../store/proposals";
import type { Brainstorm, BrainstormStep } from "../types";
import { SourcePicture } from "./SourcePicture";
import { Button, TextInput } from "./ui";

const choice = "min-h-[60px] rounded-xl border px-3.5 py-2 text-left";
const frame = "outline-none my-4 max-w-[62ch] space-y-4 rounded-2xl border border-border bg-surface p-4 text-sm shadow-soft [overflow-wrap:anywhere] sm:p-5";
const THINKING = "Thinking about your picture…";
const NOTHING_ELSE = "Nothing else";

const shuffled = <T,>(items: T[]): T[] => items.map((item) => ({ item, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ item }) => item);

interface QuestionProps {
  step: BrainstormStep;
  disabled: boolean;
  canFinish: boolean;
  focus: boolean;
  onAnswer: (answers: string[]) => void;
  onFinish: (answers: string[]) => void;
  onKeep?: () => void;
}

function Question({ step, disabled, canFinish, focus, onAnswer, onFinish, onKeep }: QuestionProps) {
  const [picked, setPicked] = useState(step.answers.filter((a) => a !== NOTHING_ELSE));
  const [own, setOwn] = useState("");
  const typed = own.trim();
  const added = picked.filter((p) => !step.options.some((o) => o.label === p)).map((label) => ({ label, hint: "Your own idea" }));
  const unsent = [...picked, ...(typed && !picked.includes(typed) ? [typed] : [])];
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) heading.current?.focus({ preventScroll: true });
  }, [focus]);

  function choose(labels: string[]) {
    setPicked(labels);
    onAnswer(labels);
  }

  function toggle(label: string) {
    if (!step.multi) return onKeep && picked.includes(label) ? onKeep() : choose([label]);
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
    <>
      <h3 ref={heading} tabIndex={-1} className="text-lg outline-none font-semibold leading-tight">{step.question}</h3>
      <div role="group" aria-label={step.question} className="grid gap-2.5 sm:grid-cols-2">
        {[...step.options, ...added].map(({ label, hint }) => (
          <Button key={label} variant="bare" disabled={disabled} aria-pressed={picked.includes(label)} onClick={() => toggle(label)}
            className={`${choice} ${picked.includes(label) ? "border-accent bg-[color-mix(in_srgb,var(--accent)_15%,transparent)]" : "border-border bg-surface enabled:hover:border-accent disabled:opacity-60"}`}>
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
      <div className="mt-auto flex flex-wrap items-center gap-2.5">
        {step.multi && (
          <Button variant="primary" className="min-h-[44px]" disabled={disabled}
            onClick={() => onAnswer(unsent.length ? unsent : [NOTHING_ELSE])}>
            {unsent.length ? "Next" : NOTHING_ELSE}
          </Button>
        )}
        <Button variant="secondary" className="min-h-[44px]" disabled={disabled}
          onClick={() => choose(shuffled(step.options).slice(0, step.multi ? 2 : 1).map((o) => o.label))}>You choose</Button>
        {onKeep && <Button className="min-h-[44px]" disabled={disabled} onClick={onKeep}>Keep my answer</Button>}
        {canFinish && (
          <Button variant="bare" className="ml-auto min-h-[44px] rounded font-medium text-accent underline underline-offset-4 disabled:opacity-50"
            disabled={disabled} onClick={() => onFinish(step.multi ? unsent : typed ? [typed] : [])}>That’s enough, describe it</Button>
        )}
      </div>
    </>
  );
}

function Header({ label, working }: { label: string; working: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-[13px] text-muted">
      <span>{label}</span>
      <p role="status" className="motion-safe:animate-pulse">{working ? THINKING : ""}</p>
    </div>
  );
}

function QuestionSkeleton() {
  const block = "rounded-xl bg-bubble motion-safe:animate-pulse";
  return (
    <div aria-hidden="true" className="flex flex-col gap-4">
      <div className={`h-6 w-2/3 ${block}`} />
      <div className="grid gap-2.5 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => <div key={i} className={`h-[60px] ${block}`} />)}
      </div>
      <div className={`h-[44px] ${block}`} />
      <div className={`h-[44px] w-32 ${block}`} />
    </div>
  );
}

export function BrainstormPending() {
  return (
    <section aria-label="Picture brainstorm" className={frame}>
      <Header label="Question 1" working />
      <QuestionSkeleton />
    </section>
  );
}

export function BrainstormCard({ chatId, seq, storm }: { chatId: string; seq: number; storm: Brainstorm }) {
  const { busy, brainstorm } = useProposalActions(chatId);
  const working = useProposals((s) => Boolean(s.working[storm.id]));
  const error = useProposals((s) => s.errors[storm.id]);
  const [editing, setEditing] = useState<number | null>(null);
  const [acted, setActed] = useState(false);
  const [kept, setKept] = useState<{ height: number; width: number } | null>(null);
  const card = useRef<HTMLElement>(null);
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const forgetAtNewWidth = () => setKept((now) => (now && question.current?.offsetWidth === now.width ? now : null));
    window.addEventListener("resize", forgetAtNewWidth);
    return () => window.removeEventListener("resize", forgetAtNewWidth);
  }, []);
  const current = editing ?? storm.steps.findIndex((s) => s.answers.length === 0);
  const step = storm.steps[current];
  const answered = storm.steps.map((s, i) => ({ ...s, i })).filter((s) => s.answers.length > 0 && s.i !== current);
  const stuck = !step && !working && (storm.description_due || !storm.offer_id);
  const loading = working && !step && !storm.description_due;

  function headerLabel() {
    if (step) return `Question ${current + 1}${step.multi ? ", pick any" : ""}`;
    if (loading) return `Question ${storm.steps.length + 1}`;
    return answered.length ? "Your answers" : "Your picture";
  }
  function edit(index: number | null) {
    setEditing(index);
    setActed(true);
    if (index === null) card.current?.focus({ preventScroll: true });
  }
  async function send(body: Parameters<typeof brainstorm>[2]) {
    setActed(true);
    const box = question.current;
    setKept(box && { height: box.offsetHeight, width: box.offsetWidth });
    card.current?.focus({ preventScroll: true });
    await brainstorm(seq, storm.id, body);
    setEditing(null);
  }

  return (
    <section ref={card} tabIndex={-1} aria-label="Picture brainstorm" className={frame}>
      <Header label={headerLabel()} working={working} />
      {storm.edit_of && step && (
        <SourcePicture chatId={chatId} id={storm.edit_of} />
      )}
      {step && (
        <div ref={question} className="flex flex-col gap-4" style={{ minHeight: kept?.height }}>
          <Question key={`${current}:${step.question}`} step={step} disabled={busy} canFinish={answered.length > 0} focus={acted && !working}
            onAnswer={(answers) => void send({ step: current, answers })}
            onFinish={(answers) => void send(answers.length ? { step: current, answers, finish: true } : { finish: true })}
            onKeep={editing === null ? undefined : () => edit(null)} />
        </div>
      )}
      {loading && <QuestionSkeleton />}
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
      {error && <p role="alert" className="text-warn-bar">{error}</p>}
      {stuck && (
        <div className="flex flex-wrap items-center gap-3">
          {!error && <p className="text-muted">The next step did not come through.</p>}
          <Button variant="secondary" disabled={busy} onClick={() => void send({})}>Try again</Button>
        </div>
      )}
    </section>
  );
}
