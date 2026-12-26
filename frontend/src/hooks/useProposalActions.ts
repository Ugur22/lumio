import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { withSize } from "../lib/illustrations";
import { useNotifications } from "../store/notifications";
import { sceneKey, useProposals } from "../store/proposals";
import { isActiveStream, useStream } from "../store/stream";
import type { BrainstormAnswerBody, Chat, ProposedImage } from "../types";
import { chatKey, visualsKey } from "./useChats";

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

export function useProposalActions(chatId: string) {
  const qc = useQueryClient();
  const working = useProposals((s) => Boolean(s.busy[chatId]));
  const replying = useStream((s) => isActiveStream(s.streams[chatId]));

  async function run(kind: "generating" | "skipping" | "writing", steps: { key: string; call: () => Promise<Chat>; settled?: () => void }[]) {
    if (useProposals.getState().busy[chatId]) return;
    useProposals.setState((s) => ({ busy: { ...s.busy, [chatId]: true } }));
    for (const { key, call, settled } of steps) {
      useProposals.setState((s) => ({ working: { ...s.working, [key]: kind }, errors: without(s.errors, key) }));
      let failed = false;
      try {
        const updated = await call();
        qc.setQueryData(chatKey(chatId), updated);
        useProposals.setState((s) => ({ edits: without(s.edits, key), sizes: without(s.sizes, key) }));
        if (kind === "generating") useNotifications.getState().notifyReady(updated.id, updated.title, "Image ready");
      } catch (err) {
        failed = true;
        useProposals.setState((s) => ({ errors: { ...s.errors, [key]: (err as Error).message } }));
        await qc.invalidateQueries({ queryKey: chatKey(chatId) });
      }
      // TanStack Query notifies on a timer; without this wait one render shows the old chat as no longer working.
      await new Promise((resolve) => setTimeout(resolve, 0));
      // In the same tick as `working` clears, so no render sees one without the other.
      settled?.();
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
        call: () => {
          const { edits, sizes } = useProposals.getState();
          const { size, price } = withSize(o, sizes[o.id]);
          return api.generateImage(chatId, o.id, price, edits[o.id] ?? o.prompt, size === o.size ? undefined : size);
        },
      }))),
    skip: (offer: ProposedImage) => run("skipping", [{ key: offer.id, call: () => api.skipImage(chatId, offer.id) }]),
    brainstorm: (seq: number, id: string, body: Omit<BrainstormAnswerBody, "seq" | "id" | "stepwise">, settled?: () => void) =>
      run("writing", [{
        key: id,
        settled,
        call: async () => {
          const chat = await api.answerBrainstorm(chatId, { seq, id, ...body, stepwise: true });
          if (!chat.messages[seq]?.brainstorm?.description_due) return chat;
          // Saved answers go on screen before the slower call that writes the description.
          qc.setQueryData(chatKey(chatId), chat);
          return api.answerBrainstorm(chatId, { seq, id, stepwise: true });
        },
      }]),
    picture: (seq: number, prompt?: string, editOf?: string, editSources?: string[]) =>
      run("writing", [{ key: sceneKey(chatId, seq), call: () => api.pictureScene(chatId, seq, prompt, editOf, editSources) }]),
  };
}
