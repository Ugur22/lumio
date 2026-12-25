import { useState, type FormEvent } from "react";
import { NOTHING_ELSE } from "../../lib/brainstorm";
import type { BrainstormStep } from "../../types";
import { CheckIcon } from "../icons";
import { Button, TextInput } from "../ui";
import { Heading } from "./Heading";

const shuffled = <T,>(items: T[]): T[] => items.map((item) => ({ item, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ item }) => item);

function Option({ label, hint, multi, picked, disabled, onClick }: { label: string; hint: string; multi: boolean; picked: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <Button variant="bare" disabled={disabled} aria-pressed={picked} onClick={onClick}
      className={`flex min-h-[60px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left ${picked ? "border-accent bg-[color-mix(in_srgb,var(--accent)_15%,transparent)]" : "border-border bg-surface enabled:hover:border-accent disabled:opacity-60"}`}>
      <span aria-hidden="true" className={`grid size-4 shrink-0 place-items-center border-2 ${multi ? "rounded-[4px]" : "rounded-full"} ${picked ? "border-accent bg-accent text-on-accent" : "border-muted"}`}>
        {picked && <CheckIcon size={11} strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span className="block font-semibold">{label}</span>
        {hint && <span className="block text-[13px] text-muted">{hint}</span>}
      </span>
    </Button>
  );
}

interface Props {
  step: BrainstormStep;
  // A pick that could not be saved, put back.
  restore?: string[];
  disabled: boolean;
  canFinish: boolean;
  focus: boolean;
  onAnswer: (answers: string[]) => void;
  onFinish: (answers: string[]) => void;
  onKeep?: () => void;
}

export function Question({ step, restore, disabled, canFinish, focus, onAnswer, onFinish, onKeep }: Props) {
  const [picked, setPicked] = useState((restore ?? step.answers).filter((a) => a !== NOTHING_ELSE));
  const [own, setOwn] = useState("");
  const typed = own.trim();
  const added = picked.filter((p) => !step.options.some((o) => o.label === p)).map((label) => ({ label, hint: "Your own idea" }));
  const unsent = [...picked, ...(typed && !picked.includes(typed) ? [typed] : [])];

  function choose(labels: string[]) {
    setPicked(labels);
    onAnswer(labels);
  }

  function toggle(label: string) {
    if (!step.multi) return onKeep && step.answers.includes(label) ? onKeep() : choose([label]);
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
      <Heading focus={focus} detail={step.multi ? "Pick as many as you like" : "Pick one to continue"}>{step.question}</Heading>
      <div role="group" aria-label={step.question} className="grid gap-2 sm:grid-cols-2">
        {[...step.options, ...added].map(({ label, hint }) => (
          <Option key={label} label={label} hint={hint} multi={step.multi} picked={picked.includes(label)} disabled={disabled} onClick={() => toggle(label)} />
        ))}
      </div>
      <form onSubmit={useOwn} className="flex gap-2">
        <TextInput aria-label="Your own answer" placeholder="Or type your own answer" maxLength={300} value={own} disabled={disabled}
          onChange={(e) => setOwn(e.target.value)} className="min-h-[44px] min-w-0 flex-1" />
        {typed && <Button type="submit" variant="secondary" className="min-h-[44px]" disabled={disabled}>{step.multi ? "Add" : "Use this"}</Button>}
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" className="min-h-[44px]" disabled={disabled}
          onClick={() => choose(shuffled(step.options).slice(0, step.multi ? 2 : 1).map((o) => o.label))}>Choose for me</Button>
        {onKeep && <Button className="min-h-[44px]" disabled={disabled} onClick={onKeep}>Keep my answer</Button>}
        <div className="ml-auto flex flex-wrap gap-2">
          {step.multi && (
            <Button variant="secondary" className="min-h-[44px]" disabled={disabled} onClick={() => onAnswer(unsent.length ? unsent : [NOTHING_ELSE])}>
              {unsent.length ? "Next" : NOTHING_ELSE}
            </Button>
          )}
          {canFinish && (
            <Button variant={step.multi ? "primary" : "secondary"} className="min-h-[44px]" disabled={disabled}
              onClick={() => onFinish(step.multi ? unsent : typed ? [typed] : [])}>Describe it now</Button>
          )}
        </div>
      </div>
    </>
  );
}
