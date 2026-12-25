import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { sceneKey, useProposals } from "../store/proposals";
import { useStream } from "../store/stream";
import type { BrainstormAnswerBody, Chat, ProposedImage } from "../types";
import { chatKey, visualsKey } from "./useChats";

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

export function useProposalActions(chatId: string) {
  const qc = useQueryClient();
  const working = useProposals((s) => Boolean(s.busy[chatId]));
  const replying = useStream((s) => s.pending?.chatId === chatId && s.pending.status !== "error");

  async function run(kind: "generating" | "skipping" | "writing", steps: { key: string; call: () => Promise<Chat> }[]) {
    if (useProposals.getState().busy[chatId]) return;
    useProposals.setState((s) => ({ busy: { ...s.busy, [chatId]: true } }));
    for (const { key, call } of steps) {
      useProposals.setState((s) => ({ working: { ...s.working, [key]: kind }, errors: without(s.errors, key) }));
      let failed = false;
      try {
        qc.setQueryData(chatKey(chatId), await call());
        useProposals.setState((s) => ({ edits: without(s.edits, key) }));
      } catch (err) {
        failed = true;
        useProposals.setState((s) => ({ errors: { ...s.errors, [key]: (err as Error).message } }));
        await qc.invalidateQueries({ queryKey: chatKey(chatId) });
      }
      useProposals.setState((s) => ({ working: without(s.working, key) }));
      if (failed) break;
    }
    useProposals.setState((s) => ({ busy: without(s.busy, chatId) }));
    void qc.invalidateQueries({ queryKey: visualsKey(chatId) });
  }

  return {
    busy: working || replying,
    generate: (offers: ProposedImage[]) =>
      run("generating", offers.map((o) => ({
        key: o.id,
        call: () => api.generateImage(chatId, o.id, o.price, useProposals.getState().edits[o.id] ?? o.prompt),
      }))),
    skip: (offer: ProposedImage) => run("skipping", [{ key: offer.id, call: () => api.skipImage(chatId, offer.id) }]),
    brainstorm: (seq: number, id: string, body: Omit<BrainstormAnswerBody, "seq" | "id">) =>
      run("writing", [{ key: id, call: () => api.answerBrainstorm(chatId, { seq, id, ...body }) }]),
    picture: (seq: number, prompt?: string, editOf?: string) =>
      run("writing", [{ key: sceneKey(chatId, seq), call: () => api.pictureScene(chatId, seq, prompt, editOf) }]),
  };
}
