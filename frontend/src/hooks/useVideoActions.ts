import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useNotifications } from "../store/notifications";
import { useProposals } from "../store/proposals";
import { veilNewGeneratedMedia } from "../store/spoilers";
import { isActiveStream, useStream } from "../store/stream";
import type { AcceptVideoBody, Chat } from "../types";
import { chatKey, visualsKey } from "./useChats";

const without = <T,>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

export const videoSceneKey = (chatId: string, seq: number) => `${chatId}:vid:${seq}`;
export const animateKey = (chatId: string, imageId: string) => `${chatId}:anim:${imageId}`;

export function useVideoActions(chatId: string) {
  const qc = useQueryClient();
  const working = useProposals((s) => Boolean(s.busy[chatId]));
  const replying = useStream((s) => isActiveStream(s.streams[chatId]));

  async function run(kind: "generating" | "skipping" | "writing", key: string, call: () => Promise<Chat>) {
    if (useProposals.getState().busy[chatId]) return;
    useProposals.setState((s) => ({ busy: { ...s.busy, [chatId]: true }, working: { ...s.working, [key]: kind }, errors: without(s.errors, key) }));
    try {
      const prevChat = qc.getQueryData<Chat>(chatKey(chatId));
      const updated = await call();
      if (kind === "generating") veilNewGeneratedMedia(prevChat, updated);
      qc.setQueryData(chatKey(chatId), updated);
      useProposals.setState((s) => ({ edits: without(s.edits, key) }));
      if (kind === "generating") useNotifications.getState().notifyReady(updated.id, updated.title, "Video ready");
    } catch (err) {
      useProposals.setState((s) => ({ errors: { ...s.errors, [key]: (err as Error).message } }));
      await qc.invalidateQueries({ queryKey: chatKey(chatId) });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    useProposals.setState((s) => ({ working: without(s.working, key), busy: without(s.busy, chatId) }));
    void qc.invalidateQueries({ queryKey: visualsKey(chatId) });
  }

  return {
    busy: working || replying,
    generate: (videoId: string, body: AcceptVideoBody) =>
      run("generating", videoId, () => api.generateVideo(chatId, videoId, body)),
    skip: (videoId: string) =>
      run("skipping", videoId, () => api.skipVideo(chatId, videoId)),
    propose: (seq: number, prompt?: string, sourceImage?: string, sourceVideos?: string[], sourceImages?: string[]) =>
      run("writing", sourceImage ? animateKey(chatId, sourceImage) : videoSceneKey(chatId, seq), () =>
        api.proposeVideo(chatId, seq, prompt, sourceImage, sourceVideos, sourceImages),
      ),
  };
}
