import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import { withOfferCharacters, withSize } from "../lib/illustrations";
import { useNotifications } from "../store/notifications";
import { sceneKey, useProposals } from "../store/proposals";
import { veilNewGeneratedMedia } from "../store/spoilers";
import { isActiveStream, useStream } from "../store/stream";
import type { BrainstormAnswerBody, Character, Chat, ProposedImage } from "../types";
import { charactersKey } from "./useCharacters";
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
        const prevChat = qc.getQueryData<Chat>(chatKey(chatId));
        const updated = await call();
        if (kind === "generating") veilNewGeneratedMedia(prevChat, updated);
        qc.setQueryData(chatKey(chatId), updated);
        useProposals.setState((s) => ({ edits: without(s.edits, key), sizes: without(s.sizes, key), characters: without(s.characters, key) }));
        if (kind === "generating") useNotifications.getState().notifyReady(updated.id, updated.title, "Image ready");
      } catch (err) {
        failed = true;
        useProposals.setState((s) => ({ errors: { ...s.errors, [key]: (err as Error).message } }));
        // A 409 on the price can mean that a character's photos changed elsewhere.
        if (err instanceof ApiError && err.status === 409) void qc.invalidateQueries({ queryKey: charactersKey });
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
    // `onSaved` runs only for a call that went through: not for one that failed, nor for a click while another is running.
    generate: (offers: ProposedImage[], chosen?: string[], onSaved?: (chat: Chat) => void) =>
      run("generating", offers.map((o) => ({
        key: o.id,
        call: async () => {
          const { edits, sizes, characters } = useProposals.getState();
          const library = qc.getQueryData<Character[]>(charactersKey);
          const pickedChars = chosen ?? characters[o.id];
          const { size, price } = withOfferCharacters(o, sizes[o.id], pickedChars, library);
          const chat = await api.generateImage(
            chatId,
            o.id,
            price,
            edits[o.id] ?? o.prompt,
            size === o.size ? undefined : size,
            pickedChars,
          );
          onSaved?.(chat);
          return chat;
        },
      }))),
    skip: (offer: ProposedImage, onSaved?: (chat: Chat) => void) =>
      run("skipping", [{
        key: offer.id,
        call: async () => {
          const chat = await api.skipImage(chatId, offer.id);
          onSaved?.(chat);
          return chat;
        },
      }]),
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
    generatePair: async (seq: number, offer: ProposedImage, afterPrompt: string, autoRunAfter: boolean) => {
      if (useProposals.getState().busy[chatId]) return;
      useProposals.setState((s) => ({ busy: { ...s.busy, [chatId]: true } }));
      const setWorking = (key: string, kind: "generating" | "writing") =>
        useProposals.setState((s) => ({ working: { ...s.working, [key]: kind }, errors: without(s.errors, key) }));
      const clearWorking = (key: string) =>
        useProposals.setState((s) => ({ working: without(s.working, key) }));
      const setErr = (key: string, err: unknown) =>
        useProposals.setState((s) => ({ errors: { ...s.errors, [key]: (err as Error).message } }));

      try {
        const failuresBefore = qc.getQueryData<Chat>(chatKey(chatId))?.messages[seq]?.failed_images?.length ?? 0;
        const prevIds = new Set(qc.getQueryData<Chat>(chatKey(chatId))?.messages[seq]?.images.map((r) => r.id) ?? []);
        const { edits, sizes, characters } = useProposals.getState();
        const pickedSize = sizes[offer.id];
        const pickedChars = characters[offer.id];
        const library = qc.getQueryData<Character[]>(charactersKey);
        const { size, price } = withOfferCharacters(offer, pickedSize, pickedChars, library);
        setWorking(offer.id, "generating");
        let afterBefore: Chat;
        try {
          const prevBefore = qc.getQueryData<Chat>(chatKey(chatId));
          afterBefore = await api.generateImage(chatId, offer.id, price, edits[offer.id] ?? offer.prompt, size === offer.size ? undefined : size, pickedChars);
          veilNewGeneratedMedia(prevBefore, afterBefore);
          qc.setQueryData(chatKey(chatId), afterBefore);
          useProposals.setState((s) => ({ edits: without(s.edits, offer.id), sizes: without(s.sizes, offer.id), characters: without(s.characters, offer.id) }));
        } catch (err) {
          setErr(offer.id, err);
          await qc.invalidateQueries({ queryKey: chatKey(chatId) });
          return;
        } finally {
          await new Promise((resolve) => setTimeout(resolve, 0));
          clearWorking(offer.id);
        }

        // The Before failed and is shown as a failure: there is nothing new to change.
        if ((afterBefore.messages[seq]?.failed_images?.length ?? 0) > failuresBefore) return;
        const imgs = afterBefore.messages[seq]?.images ?? [];
        const beforeRef = imgs.find((r) => !prevIds.has(r.id)) ?? imgs[imgs.length - 1];
        if (!beforeRef) return;

        const prevOffers = new Set((afterBefore.messages[seq]?.proposed_images ?? []).map((p) => p.id));
        const sKey = sceneKey(chatId, seq);
        setWorking(sKey, "writing");
        let withAfterOffer: Chat;
        try {
          withAfterOffer = await api.pictureScene(chatId, seq, afterPrompt.trim(), beforeRef.id);
          qc.setQueryData(chatKey(chatId), withAfterOffer);
        } catch (err) {
          setErr(sKey, err);
          await qc.invalidateQueries({ queryKey: chatKey(chatId) });
          return;
        } finally {
          await new Promise((resolve) => setTimeout(resolve, 0));
          clearWorking(sKey);
        }

        const afterOffer = (withAfterOffer.messages[seq]?.proposed_images ?? []).find(
          (p) => !prevOffers.has(p.id) && p.edit_of === beforeRef.id,
        );
        if (afterOffer && pickedSize && afterOffer.size !== pickedSize && afterOffer.sizes.some((s) => s.size === pickedSize)) {
          useProposals.setState((s) => ({ sizes: { ...s.sizes, [afterOffer.id]: pickedSize } }));
        }

        if (!autoRunAfter || !afterOffer) {
          useNotifications.getState().notifyReady(withAfterOffer.id, withAfterOffer.title, "Before image ready");
          return;
        }

        const { size: afterSize, price: afterPrice } = withSize(afterOffer, pickedSize);
        setWorking(afterOffer.id, "generating");
        try {
          const prevFinal = qc.getQueryData<Chat>(chatKey(chatId));
          const finalChat = await api.generateImage(
            chatId,
            afterOffer.id,
            afterPrice,
            afterOffer.prompt,
            afterSize === afterOffer.size ? undefined : afterSize,
          );
          veilNewGeneratedMedia(prevFinal, finalChat);
          qc.setQueryData(chatKey(chatId), finalChat);
          useProposals.setState((s) => ({ edits: without(s.edits, afterOffer.id), sizes: without(s.sizes, afterOffer.id) }));
          useNotifications.getState().notifyReady(finalChat.id, finalChat.title, "Before & After ready");
        } catch (err) {
          setErr(afterOffer.id, err);
          await qc.invalidateQueries({ queryKey: chatKey(chatId) });
        } finally {
          await new Promise((resolve) => setTimeout(resolve, 0));
          clearWorking(afterOffer.id);
        }
      } finally {
        useProposals.setState((s) => ({ busy: without(s.busy, chatId) }));
        void qc.invalidateQueries({ queryKey: visualsKey(chatId) });
      }
    },
  };
}
