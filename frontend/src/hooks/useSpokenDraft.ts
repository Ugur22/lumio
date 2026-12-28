import { useEffect, useState } from "react";
import { useVoiceRecorder } from "./useVoiceRecorder";

interface Options {
  // The open chat: a message still being written down is not sent to a chat opened in the meantime.
  chatKey?: string;
  canSend: boolean;
  // Reads the field itself, because the draft may have changed while the recording was written down.
  readDraft: () => string;
  setDraft: (text: string) => void;
  send: (text: string) => void;
  onNotice: (notice: string | null) => void;
}

// Adds what was said to the draft. Pressing Send during a recording finishes it and sends the draft once the words are in.
export function useSpokenDraft({ chatKey, canSend, readDraft, setDraft, send, onNotice }: Options) {
  const [sendQueued, setSendQueued] = useState(false);
  useEffect(() => setSendQueued(false), [chatKey]);

  const recorder = useVoiceRecorder({
    onText: (text) => {
      const draft = readDraft();
      const next = draft + (draft && !/\s$/.test(draft) ? " " : "") + text;
      setSendQueued(false);
      if (sendQueued && canSend) send(next.trim());
      else setDraft(next);
    },
    onNotice: (notice) => {
      setSendQueued(false);
      onNotice(notice);
    },
  });

  function finishAndSend() {
    setSendQueued(true);
    recorder.stop();
  }

  const speaking = recorder.state.phase === "recording" || recorder.state.phase === "writing";
  return { recorder, speaking, sendQueued, finishAndSend };
}
