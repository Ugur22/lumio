export const SILENCE_MS = 2000;
export const NO_SPEECH_MS = 8000;
const TICK_MS = 100;
// Two ticks in a row, so the click that started the recording does not count as speech.
const SPEECH_TICKS = 2;
// Browsers slow timers down in a hidden tab; with readings this far apart, words in between would be missed.
const MAX_GAP_MS = 500;
// Volumes are RMS, 0 to 1. Speech stands out from the room's own noise, within limits: a quiet room must not make a
// breath count, and talking from the first moment must not be taken for the noise of the room.
const MIN_THRESHOLD = 0.008;
const MAX_THRESHOLD = 0.04;
const ABOVE_ROOM = 2.5;
const ROOM_RISE = 1.02;

export type Verdict = "listening" | "finished" | "nothing";

// Feed it the volume at a steady pace. "finished": speech, then silence. "nothing": no speech at all.
export function createSilenceDetector() {
  let room = Infinity;
  let loudTicks = 0;
  let spoke = false;
  let quietSince: number | null = null;
  let last: number | null = null;

  return (level: number, now: number): Verdict => {
    if (quietSince === null || last === null || now - last > MAX_GAP_MS) quietSince = now;
    last = now;
    // Follows a drop at once and a rise slowly, so the gaps between words keep it at the level of the room.
    room = Math.min(level, Math.max(room, MIN_THRESHOLD / ABOVE_ROOM) * ROOM_RISE);
    const threshold = Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, room * ABOVE_ROOM));
    loudTicks = level >= threshold ? loudTicks + 1 : 0;
    if (loudTicks >= SPEECH_TICKS) {
      spoke = true;
      quietSince = now;
    }
    if (now - quietSince < (spoke ? SILENCE_MS : NO_SPEECH_MS)) return "listening";
    return spoke ? "finished" : "nothing";
  };
}

// Reports the microphone's volume until the returned function is called. Without Web Audio it reports nothing, and the
// recording is simply stopped by hand.
export function watchVolume(stream: MediaStream, onLevel: (level: number) => void): () => void {
  if (typeof AudioContext === "undefined") return () => undefined;
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  void context.resume().catch(() => undefined);
  const timer = setInterval(() => {
    // A suspended context reads as pure silence, which would throw away real speech.
    if (context.state !== "running") return;
    analyser.getFloatTimeDomainData(samples);
    onLevel(Math.sqrt(samples.reduce((sum, s) => sum + s * s, 0) / samples.length));
  }, TICK_MS);
  return () => {
    clearInterval(timer);
    void context.close().catch(() => undefined);
  };
}
