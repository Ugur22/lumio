import { useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { useElapsed } from "../hooks/useElapsed";
import type { VoiceRecorder } from "../hooks/useVoiceRecorder";
import { Tip } from "./ComposerParts";
import { MicIcon, SpinnerIcon } from "./icons";
import { cx } from "./ui/styles";

// A press shorter than this is a click, not a hold.
const HOLD_MS = 350;
const CANCEL_DISTANCE = 80;

interface Press {
  at: number;
  x: number;
  y: number;
}

function RecordingPill({ startedAt, held, cancelling }: { startedAt: number; held: boolean; cancelling: boolean }) {
  const seconds = Math.floor(useElapsed(startedAt) / 1000);
  const hint = cancelling ? "Release to cancel" : held ? "Release to write, slide away to cancel" : "Stops when you finish talking";
  return (
    <div
      className={cx(
        "pointer-events-none absolute bottom-full right-0 z-20 mb-2 flex max-w-full items-center gap-2 rounded-full border bg-surface px-3 py-1.5 text-[13px] shadow-lift",
        cancelling ? "border-warn-bar text-warn-bar" : "border-border text-text",
      )}
    >
      <span aria-hidden="true" className="size-2 flex-none rounded-full bg-warn-bar" />
      <span aria-hidden="true" className="tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
      <span role="status">{hint}</span>
    </div>
  );
}

// Hold to talk. A mouse click or a key press starts it hands-free instead: it ends when the talking does, or on the next click.
export function VoiceButton({ phone, recorder }: { phone: boolean; recorder: VoiceRecorder }) {
  const { state, start, letGo, stop, cancel } = recorder;
  const press = useRef<Press | null>(null);
  const [held, setHeld] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const recording = state.phase === "recording";
  const writing = state.phase === "writing";
  // The recording pill takes the same spot, and a phone has no hover.
  const tip = !phone && state.phase === "idle";

  const away = (e: PointerEvent) => press.current !== null && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > CANCEL_DISTANCE;

  function endPress() {
    press.current = null;
    setHeld(false);
    setCancelling(false);
  }

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || writing) return;
    // Also the way out when the permission prompt swallowed the release and the recording kept running.
    if (state.phase !== "idle") {
      if (recording) stop();
      else cancel();
      return;
    }
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { at: Date.now(), x: e.clientX, y: e.clientY };
    setHeld(true);
    void start();
  }

  function onPointerUp(e: PointerEvent) {
    if (!press.current) return;
    const quick = Date.now() - press.current.at < HOLD_MS;
    const cancelled = away(e);
    endPress();
    // Send, Enter or the time limit already finished this recording; letting go must not throw it away.
    if (writing) return;
    if (cancelled) cancel();
    else if (quick && e.pointerType === "mouse") letGo();
    else if (quick) cancel("Hold the microphone while you talk.");
    else if (recording) stop();
    else cancel("The microphone was not ready yet. Hold it again and talk when the timer starts.");
  }

  function onPointerCancel() {
    if (!press.current) return;
    endPress();
    cancel();
  }

  // Pointer clicks are handled above; only a keyboard or screen reader click has no detail.
  function onClick(e: MouseEvent) {
    if (e.detail !== 0 || writing) return;
    if (recording) stop();
    else if (state.phase === "idle") void start(true);
    else cancel();
  }

  return (
    <div className="group/tip flex-none">
      {recording && <RecordingPill startedAt={state.startedAt} held={held} cancelling={cancelling} />}
      <button
        type="button"
        aria-label={recording ? "Finish recording" : writing ? "Writing down what you said" : "Voice input"}
        aria-pressed={recording}
        aria-busy={writing || undefined}
        aria-describedby={tip ? "voice-tip" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={(e) => setCancelling(away(e))}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={onClick}
        // Keeps the text field focused, so the phone keyboard does not close under the finger.
        onMouseDown={(e) => e.preventDefault()}
        // A long press would otherwise open the browser's own menu.
        onContextMenu={(e) => e.preventDefault()}
        className={cx(
          "grid flex-none touch-none select-none place-items-center transition-colors [-webkit-touch-callout:none] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent motion-reduce:transition-none",
          "rounded-full",
          phone ? "size-10" : "size-8",
          recording ? "bg-warn-bar text-on-accent" : state.phase === "idle" ? "text-muted hover:bg-bubble hover:text-text" : "text-accent",
        )}
      >
        {writing ? (
          <SpinnerIcon width={phone ? 18 : 16} height={phone ? 18 : 16} className="animate-spin motion-reduce:animate-none" />
        ) : (
          <MicIcon size={phone ? 18 : 16} />
        )}
      </button>
      {tip && (
        <Tip id="voice-tip" title="Talk instead of typing" align="right">
          Hold while you talk, or click once and it stops when you finish. The words land in the message box.
        </Tip>
      )}
    </div>
  );
}
