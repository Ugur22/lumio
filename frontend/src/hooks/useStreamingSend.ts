import { useCallback, useEffect, useRef } from "react";
import { ApiError } from "../api";
import { createSmoother } from "../lib/smoother";
import { useCharacterPicks } from "../store/characterPicks";
import { DRAFT_KEY, useStream } from "../store/stream";
import type { Attachment } from "../lib/images";
import type { VideoAttachment } from "../lib/videoUploads";
import { picksAfterReply } from "../lib/brainstorm";
import { trialFailure, type TrialFailure } from "../lib/trial";
import type { Chat, ChatModelBody } from "../types";
import { useSendMessage } from "./useChats";

interface Options {
  // The trial refused the send (used up, or full for today); the app opens Providers when it ended.
  onTrialRefused?: (failure: TrialFailure) => void;
  // There is no provider to send to (the first-run onboarding is showing); a send is dropped without an error.
  blocked?: boolean;
}

export interface SendExtras {
  draftKey?: string;
  videoAttachments?: VideoAttachment[];
  characterIds?: string[];
  pinCharacterIds?: string[];
  onCreated?: (chat: Chat) => void;
  onDropped?: (chatId: string) => void;
}

interface ActiveRun {
  key: string;
  controller: AbortController;
  smoother: ReturnType<typeof createSmoother>;
  streamed: string;
  reasoned: string;
  frame: number;
}

export function useStreamingSend({ onTrialRefused, blocked = false }: Options = {}) {
  const refusing = useRef(blocked);
  refusing.current = blocked;
  const refused = useRef(onTrialRefused);
  refused.current = onTrialRefused;
  const sendMessage = useSendMessage();
  const runs = useRef(new Map<string, ActiveRun>());

  const send = useCallback(
    (
      chatId: string | null,
      content: string,
      attachments: Attachment[],
      web: boolean,
      illustrate: boolean,
      onSaved: (chat: Chat) => void,
      model?: ChatModelBody,
      confirm = false,
      video = false,
      extras?: SendExtras,
    ) => {
      // Not a failure: the composer and tiles are already locked, so this only catches paths that slip past them.
      if (refusing.current) return;
      const initialKey = chatId ?? extras?.draftKey ?? DRAFT_KEY;
      if (runs.current.has(initialKey)) return;

      const controller = new AbortController();
      // Text is released on a fixed beat instead of as it arrives; each release is one store update, so markdown
      // is parsed at most once per beat.
      const run: ActiveRun = {
        key: initialKey,
        controller,
        smoother: createSmoother((chunk) => {
          run.streamed += chunk;
          useStream.getState().setReply(run.key, run.streamed);
        }),
        streamed: "",
        reasoned: "",
        frame: 0,
      };
      runs.current.set(initialKey, run);
      // Only a send that uses the picks takes them: a starter or "ask about this run" goes out without them.
      if (extras?.characterIds?.length) useCharacterPicks.getState().holdSent(initialKey);

      // Reasoning is not smoothed, but it can arrive faster than frames, so it is applied once per frame.
      const flushReasoning = () => {
        cancelAnimationFrame(run.frame);
        run.frame = 0;
        if (!run.reasoned) return;
        const text = run.reasoned;
        run.reasoned = "";
        useStream.getState().addReasoning(run.key, text);
      };

      const onReasoning = (text: string) => {
        run.reasoned += text;
        if (!run.frame) run.frame = requestAnimationFrame(flushReasoning);
      };

      // Whatever is still buffered goes out at once, so what is shown matches what the server saves.
      const endStream = () => {
        run.smoother.flush();
        flushReasoning();
        if (runs.current.get(run.key) === run) runs.current.delete(run.key);
      };

      const videoAttachments = extras?.videoAttachments ?? [];
      useStream.getState().start(
        initialKey,
        chatId,
        content,
        attachments.map((a) => a.preview),
        illustrate,
        confirm,
        videoAttachments.map((v) => v.preview),
      );

      void sendMessage({
        chatId,
        content,
        images: attachments.map((a) => a.upload),
        ...(videoAttachments.length > 0 && { videoAttachments }),
        ...(extras?.characterIds && extras.characterIds.length > 0 && { characterIds: extras.characterIds }),
        ...(extras?.pinCharacterIds && extras.pinCharacterIds.length > 0 && { pinCharacterIds: extras.pinCharacterIds }),
        web,
        illustrate,
        video,
        model,
        signal: controller.signal,
        onCreated: (created) => {
          if (runs.current.get(run.key) === run) {
            runs.current.delete(run.key);
            runs.current.set(created.id, run);
          }
          const prevKey = run.key;
          run.key = created.id;
          useStream.getState().bind(prevKey, created.id, created.id);
          useCharacterPicks.getState().move(prevKey, created.id);
          extras?.onCreated?.(created);
        },
        onDropped: (droppedId) => {
          if (runs.current.get(run.key) === run) {
            runs.current.delete(run.key);
            runs.current.set(initialKey, run);
          }
          run.key = initialKey;
          useStream.getState().bind(droppedId, initialKey, null);
          useCharacterPicks.getState().move(droppedId, initialKey);
          extras?.onDropped?.(droppedId);
        },
        onDelta: (text) => run.smoother.push(text),
        onReasoning,
        onSources: (sources, notes, query) => useStream.getState().setSources(run.key, sources, notes, query),
        onIllustrationFailed: (failure) => useStream.getState().addFailure(run.key, failure),
      }).then(
        (saved) => {
          endStream();
          if (run.key !== saved.id) {
            useStream.getState().bind(run.key, saved.id, saved.id);
            run.key = saved.id;
          }
          useStream.getState().clear(run.key);
          useCharacterPicks.getState().settleSent(run.key, picksAfterReply(saved));
          onSaved(saved);
        },
        (err: Error) => {
          endStream();
          useCharacterPicks.getState().restoreSent(run.key);
          // Stopping before any text arrives surfaces as an abort error; that is the user's choice, not a failure.
          if (controller.signal.aborted) {
            useStream.getState().fail(run.key, "Stopped. Nothing was generated.", true);
            return;
          }
          const trial = trialFailure(err);
          if (trial) {
            useStream.getState().fail(run.key, trial.message, true);
            refused.current?.(trial);
            return;
          }
          const busy = err instanceof ApiError && err.status === 409 && /already being generated/i.test(err.message);
          useStream.getState().fail(run.key, err.message, false, busy);
        },
      );
    },
    [sendMessage],
  );

  // Stop flushes buffered text and aborts the stream; useSendMessage awaits /messages/cancel before cleanup.
  const stop = useCallback((key?: string) => {
    const targets = key !== undefined ? [runs.current.get(key)].filter((r): r is ActiveRun => Boolean(r)) : Array.from(runs.current.values());
    for (const run of targets) {
      run.smoother.flush();
      run.controller.abort();
    }
  }, []);

  // Leaving the app (sign-out, a lost session) ends streams in flight instead of letting them write into a store
  // that now belongs to the next screen.
  useEffect(
    () => () => {
      for (const run of runs.current.values()) {
        run.controller.abort();
        run.smoother.cancel();
        cancelAnimationFrame(run.frame);
      }
      runs.current.clear();
    },
    [],
  );

  return { send, stop };
}
