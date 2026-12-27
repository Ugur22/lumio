import { useRef, useState } from "react";
import { downloadSideBySide } from "../lib/stitchImages";
import { AttachedImage } from "./AttachedImage";
import { Button, focusRing } from "./ui";

type Mode = "side-by-side" | "slider" | "after";

interface Props {
  beforeUrl: string;
  afterUrl: string;
  afterId?: string;
  label: string;
  filename?: string;
}

const MODES: { value: Mode; label: string }[] = [
  { value: "side-by-side", label: "Side by side" },
  { value: "slider", label: "Slider" },
  { value: "after", label: "After only" },
];

export function BeforeAfterView({ beforeUrl, afterUrl, afterId, label, filename = "before-after.png" }: Props) {
  const [mode, setMode] = useState<Mode>("side-by-side");
  const [beforeExpired, setBeforeExpired] = useState(false);
  const [split, setSplit] = useState(50);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  if (beforeExpired) {
    return <AttachedImage url={afterUrl} label={label} />;
  }

  function updateSplitFromClientX(clientX: number) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = Math.round(((clientX - rect.left) / rect.width) * 100);
    setSplit(Math.min(100, Math.max(0, pct)));
  }

  async function saveStitched() {
    setSaving(true);
    setSaveError(null);
    try {
      await downloadSideBySide(beforeUrl, afterUrl, filename);
    } catch (err) {
      setSaveError((err as Error).message || "Could not export side-by-side image.");
    } finally {
      setSaving(false);
    }
  }

  const pill = `cursor-pointer rounded-md px-2 py-0.5 text-xs font-medium text-muted transition-colors hover:text-text aria-pressed:bg-surface aria-pressed:text-accent aria-pressed:shadow-soft ${focusRing}`;
  const badge = "pointer-events-none absolute left-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Comparison view" className="inline-flex rounded-lg border border-border bg-bg p-0.5">
          {MODES.map((m) => (
            <button key={m.value} type="button" aria-pressed={mode === m.value} onClick={() => setMode(m.value)} className={pill}>
              {m.label}
            </button>
          ))}
        </div>
        <Button variant="link" className="text-[12px]" disabled={saving} onClick={() => void saveStitched()}>
          {saving ? "Preparing PNG…" : "Download side-by-side"}
        </Button>
      </div>

      {mode === "side-by-side" && (
        <div className="grid grid-cols-2 gap-2">
          <div className="relative">
            <AttachedImage url={beforeUrl} label={`${label} (before)`} wide onExpired={() => setBeforeExpired(true)} />
            <span className={badge}>Before</span>
          </div>
          <div className="relative">
            <AttachedImage url={afterUrl} label={`${label} (after)`} mediaId={afterId} wide />
            <span className={badge}>After</span>
          </div>
        </div>
      )}

      {mode === "slider" && (
        <div
          ref={stageRef}
          onPointerDown={(e) => {
            if (e.target instanceof HTMLInputElement) return;
            e.currentTarget.setPointerCapture?.(e.pointerId);
            updateSplitFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.buttons !== 1) return;
            updateSplitFromClientX(e.clientX);
          }}
          className="relative select-none overflow-hidden rounded-xl border border-border bg-surface touch-none"
        >
          <img src={afterUrl} alt={`${label} (after)`} draggable={false} className="block w-full" />
          <img
            src={beforeUrl}
            alt={`${label} (before)`}
            draggable={false}
            onError={() => setBeforeExpired(true)}
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            className="pointer-events-none absolute inset-0 size-full object-cover"
          />
          <span className={badge}>Before</span>
          <span className="pointer-events-none absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-xs">
            After
          </span>
          <div
            aria-hidden="true"
            style={{ left: `${split}%` }}
            className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.6)]"
          >
            <span className="absolute left-1/2 top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/80 bg-black/65 text-[11px] font-semibold text-white shadow">
              ↔
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={split}
            aria-label="Before and after split"
            onChange={(e) => setSplit(Number(e.target.value))}
            className="absolute inset-0 m-0 size-full cursor-ew-resize opacity-0"
          />
        </div>
      )}

      {mode === "after" && <AttachedImage url={afterUrl} label={label} mediaId={afterId} />}

      {saveError && <p role="alert" className="text-xs text-warn-bar">{saveError}</p>}
    </div>
  );
}
