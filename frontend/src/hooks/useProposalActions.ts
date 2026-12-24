import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useProposals } from "../store/proposals";
import { useStream } from "../store/stream";
import type { Chat, ProposedImage } from "../types";
import { chatKey, visualsKey } from "./useChats";

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

export function useProposalActions(chatId: string) {
  const qc = useQueryClient();
  const working = useProposals((s) => Boolean(s.busy[chatId]));
  const replying = useStream((s) => s.pending?.chatId === chatId && s.pending.status !== "error");

  // One at a time, and stops at the first failure so a problem with the account is not repeated for every picture.
  async function run(offers: ProposedImage[], kind: "generating" | "skipping", call: (offer: ProposedImage) => Promise<Chat>) {
    if (useProposals.getState().busy[chatId]) return;
    useProposals.setState((s) => ({ busy: { ...s.busy, [chatId]: true } }));
    for (const offer of offers) {
      useProposals.setState((s) => ({ working: { ...s.working, [offer.id]: kind }, errors: without(s.errors, offer.id) }));
      let failed = false;
      try {
        qc.setQueryData(chatKey(chatId), await call(offer));
      } catch (err) {
        failed = true;
        useProposals.setState((s) => ({ errors: { ...s.errors, [offer.id]: (err as Error).message } }));
        // The card may show an old price, or have been handled in another tab.
        await qc.invalidateQueries({ queryKey: chatKey(chatId) });
      }
      useProposals.setState((s) => ({ working: without(s.working, offer.id) }));
      if (failed) break;
    }
    useProposals.setState((s) => ({ busy: without(s.busy, chatId) }));
    void qc.invalidateQueries({ queryKey: visualsKey(chatId) });
  }

  return {
    busy: working || replying,
    generate: (offers: ProposedImage[]) => run(offers, "generating", (o) => api.generateImage(chatId, o.id, o.price)),
    skip: (offer: ProposedImage) => run([offer], "skipping", (o) => api.skipImage(chatId, o.id)),
  };
}
