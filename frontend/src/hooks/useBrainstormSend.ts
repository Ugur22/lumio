import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { answerSaved, type SentAnswer } from "../lib/brainstorm";
import { useProposals } from "../store/proposals";
import type { Brainstorm, Chat } from "../types";
import { chatKey } from "./useChats";
import { useProposalActions } from "./useProposalActions";

// What the user is doing with one question card: the reopened answer, what is being sent, and the space it took.
export function useBrainstormSend(chatId: string, seq: number, storm: Brainstorm) {
  const qc = useQueryClient();
  const { busy, brainstorm } = useProposalActions(chatId);
  const [editing, setEditing] = useState<number | null>(null);
  const [sent, setSent] = useState<SentAnswer | null>(null);
  const [draft, setDraft] = useState<SentAnswer | null>(null);
  const [acted, setActed] = useState(false);
  const [kept, setKept] = useState<{ height: number; width: number } | null>(null);
  const card = useRef<HTMLElement>(null);
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const forgetAtNewWidth = () => setKept((now) => (now && area.current?.offsetWidth === now.width ? now : null));
    window.addEventListener("resize", forgetAtNewWidth);
    return () => window.removeEventListener("resize", forgetAtNewWidth);
  }, []);

  // Keeps the focus in the card while the control that had it goes away.
  function act() {
    setActed(true);
    card.current?.focus({ preventScroll: true });
  }

  function edit(index: number | null) {
    setEditing(index);
    setDraft(null);
    setActed(true);
    if (index === null) card.current?.focus({ preventScroll: true });
  }

  async function send(body: SentAnswer) {
    const box = area.current;
    setKept(box && { height: box.offsetHeight, width: box.offsetWidth });
    act();
    setSent(body);
    setDraft(null);
    const step = body.step ?? null;
    const before = step === null ? [] : (storm.steps[step]?.answers ?? []);
    await brainstorm(seq, storm.id, body, () => {
      setSent(null);
      if (step !== null && useProposals.getState().errors[storm.id]) {
        const stored = qc.getQueryData<Chat>(chatKey(chatId))?.messages?.[seq]?.brainstorm?.steps[step]?.answers;
        // Reopens the question with the pick, rather than claiming it was saved.
        if (!answerSaved(before, stored, body.answers ?? [])) return setDraft(body);
      }
      setEditing(null);
    });
  }

  return { busy, editing, sent, draft, acted, kept, card, area, act, edit, send };
}
