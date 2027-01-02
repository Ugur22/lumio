import type { Brainstorm, BrainstormAnswerBody, BrainstormStep, Chat } from "../types";
import type { BrainstormResult } from "./illustrations";

export const NOTHING_ELSE = "Nothing else";

export type SentAnswer = Pick<BrainstormAnswerBody, "step" | "answers" | "finish">;

export type CardView =
  | "question" | "asking" | "question-failed"
  | "describing" | "description-failed" | "proposed" | "dismissed"
  | "making" | "image-failed" | "done";

// The question card the composer's picks are for. Older cards must not follow what is picked for something newer.
export const latestQuestions = (chat: Pick<Chat, "messages"> | undefined): Brainstorm | null =>
  chat?.messages.findLast((m) => m.brainstorm)?.brainstorm ?? null;

// Whether a card can still lead to a picture. A refused one counts: it can be retried, or described again.
export function awaitsPicture(chat: Pick<Chat, "messages">, storm: Brainstorm): boolean {
  if (!storm.offer_id || storm.description_due) return true;
  return chat.messages.some((m) => [...(m.proposed_images ?? []), ...(m.failed_images ?? [])].some((o) => o.id === storm.offer_id));
}

// Where a message's picks go once its reply is in: back to the composer when it starts questions, to the newest card
// when that still waits for its picture, or nowhere.
export type PicksGoTo = "composer" | "card" | "nowhere";

export function picksAfterReply(chat: Pick<Chat, "messages">): PicksGoTo {
  const started = chat.messages.at(-1)?.brainstorm;
  if (started && !started.offer_id) return "composer";
  const storm = latestQuestions(chat);
  return storm && awaitsPicture(chat, storm) ? "card" : "nowhere";
}

interface ViewInput {
  storm: Brainstorm;
  // The step whose question is open, or -1.
  current: number;
  writing: boolean;
  finishing: boolean;
  making: boolean;
  result: BrainstormResult | null;
}

export function cardView({ storm, current, writing, finishing, making, result }: ViewInput): CardView {
  // Once a description exists, the server never asks another question.
  if (writing) return storm.description_due || finishing || storm.offer_id ? "describing" : "asking";
  if (making) return "making";
  if (storm.steps[current]) return "question";
  // Before `offer_id`: while a description is due, that can still name an older picture or a dropped card.
  if (storm.description_due) return "description-failed";
  if (!storm.offer_id) return "question-failed";
  if (result?.kind === "image") return "done";
  if (result?.kind === "failed") return "image-failed";
  return result ? "proposed" : "dismissed";
}

// Index of the current stage in Questions, Description, Picture; 3 means all of them are done.
export function cardStage(view: CardView, madeBefore: boolean): number {
  if (view === "question" || view === "asking" || view === "question-failed") return 0;
  if (view === "making" || view === "image-failed") return 2;
  if (view === "done" || (view === "dismissed" && madeBefore)) return 3;
  return 1;
}

// The answers as they will be once what was just sent is saved.
export function shownSteps(steps: BrainstormStep[], sent: SentAnswer | null): (BrainstormStep & { index: number })[] {
  return steps
    .map((step, index) => ({ ...step, index, answers: sent?.step === index && sent.answers ? sent.answers : step.answers }))
    .filter((step) => step.answers.length > 0);
}

// After a failed call: whether the sent answer reached the chat all the same.
export function answerSaved(before: string[], stored: string[] | undefined, sent: string[]): boolean {
  if (!stored?.length) return false;
  const same = (a: string[], b: string[]) => a.join("\n") === b.join("\n");
  return !same(stored, before) || same(stored, sent.map((s) => s.trim()));
}

export const savedLine = (count: number) =>
  count === 0 ? "" : count === 1 ? "Your 1 answer is saved." : `Your ${count} answers are saved.`;
