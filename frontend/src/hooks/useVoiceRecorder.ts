import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { createSilenceDetector, watchVolume } from "../lib/silence";

export type VoiceState = { phase: "idle" | "starting" | "writing" } | { phase: "recording"; startedAt: number };

export type VoiceRecorder = ReturnType<typeof useVoiceRecorder>;

export const MAX_RECORDING_MS = 5 * 60_000;
// Speech stays clear at this rate, and five minutes stay far below the server's size limit.
const BITS_PER_SECOND = 32_000;
const FORMATS = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

interface Session {
  abort: AbortController;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  limit?: ReturnType<typeof setTimeout>;
  // Nothing is held down, so the recording ends by itself when the talking does.
  handsFree: boolean;
  unwatch?: () => void;
}

function micError(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") return "Lumio can't use the microphone. Allow it for this site in your browser settings.";
  if (name === "NotFoundError") return "No microphone found.";
  return "The microphone could not be started.";
}

function release(session: Session) {
  clearTimeout(session.limit);
  session.unwatch?.();
  session.stream?.getTracks().forEach((track) => track.stop());
}

export function useVoiceRecorder({ onText, onNotice }: { onText: (text: string) => void; onNotice: (notice: string | null) => void }) {
  const [state, setState] = useState<VoiceState>({ phase: "idle" });
  // The one live session. Anything that finishes after it was replaced or cancelled is dropped.
  const live = useRef<Session | null>(null);
  const handlers = useRef({ onText, onNotice });
  useEffect(() => {
    handlers.current = { onText, onNotice };
  });

  useEffect(
    () => () => {
      const session = live.current;
      live.current = null;
      if (session) discard(session);
    },
    [],
  );

  function discard(session: Session) {
    session.abort.abort();
    if (session.recorder) session.recorder.onstop = null;
    release(session);
  }

  function end(session: Session, notice: string | null) {
    if (live.current !== session) return;
    live.current = null;
    setState({ phase: "idle" });
    if (notice) handlers.current.onNotice(notice);
  }

  async function write(session: Session, audio: Blob) {
    if (audio.size === 0) return end(session, "Nothing was recorded. Try again.");
    setState({ phase: "writing" });
    try {
      const text = await api.transcribe(audio, session.abort.signal);
      if (live.current !== session) return;
      if (text) handlers.current.onText(text);
      end(session, text ? null : "No speech heard. Try again.");
    } catch (err) {
      end(session, err instanceof Error ? err.message : "The recording could not be written down.");
    }
  }

  async function start(handsFree = false) {
    if (live.current) return;
    const session: Session = { abort: new AbortController(), handsFree };
    live.current = session;
    handlers.current.onNotice(null);
    // Missing on plain http, where browsers hide the microphone altogether.
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      return end(session, "This browser can't record here. Voice input needs HTTPS and a recent browser.");
    }
    setState({ phase: "starting" });
    try {
      session.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (live.current !== session) return release(session);
      const mimeType = FORMATS.find((format) => MediaRecorder.isTypeSupported(format));
      const recorder = new MediaRecorder(session.stream, { mimeType, audioBitsPerSecond: BITS_PER_SECOND });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = () => {
        release(session);
        void write(session, new Blob(chunks, { type: recorder.mimeType || mimeType }));
      };
      recorder.start();
      session.recorder = recorder;
      session.limit = setTimeout(stop, MAX_RECORDING_MS);
      const detect = createSilenceDetector();
      session.unwatch = watchVolume(session.stream, (level) => {
        const verdict = detect(level, Date.now());
        if (!session.handsFree || live.current !== session) return;
        if (verdict === "finished") stop();
        else if (verdict === "nothing") cancel("No speech heard, so the recording stopped.");
      });
      setState({ phase: "recording", startedAt: Date.now() });
    } catch (err) {
      release(session);
      end(session, micError(err));
    }
  }

  // A press turned out to be a click: from here on the recording runs without being held.
  function letGo() {
    if (live.current) live.current.handsFree = true;
  }

  function stop() {
    const recorder = live.current?.recorder;
    if (recorder?.state === "recording") recorder.stop();
  }

  function cancel(notice: string | null = null) {
    const session = live.current;
    if (!session) return;
    discard(session);
    end(session, notice);
  }

  return { state, start, letGo, stop, cancel };
}
