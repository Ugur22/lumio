import { useShots } from "../hooks/useShots";
import { withShot } from "../lib/shots";
import { openNewShot, openShots, selectShot, useShotsStore } from "../store/shots";
import { PlusIcon } from "./icons";
import { cx, focusRing } from "./ui";

const chip = `inline-flex min-h-7 max-w-[12rem] flex-none items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors max-[720px]:min-h-9 max-[720px]:px-3 ${focusRing}`;
const quiet = "border-transparent text-muted hover:text-text";

interface Props {
  draft: string;
  // Replaces the draft and puts the cursor back in the input, so Enter sends instead of pressing the chip again.
  onDraft: (text: string) => void;
}

// Saved scenes above the input: selecting one is enough to send, and typed words become a change to that scene.
export function ShotChips({ draft, onDraft }: Props) {
  const shots = useShots().data ?? [];
  const selected = useShotsStore((s) => s.selected);
  const typed = draft.trim();

  return (
    <div role="group" aria-label="Shots" className="mb-1.5 flex items-center gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
      {shots.map((shot) => {
        const active = selected?.id === shot.id;
        return (
          <button
            key={shot.id}
            type="button"
            aria-pressed={active}
            title={shot.text}
            onClick={() => {
              selectShot(active ? null : shot);
              onDraft(draft);
            }}
            className={cx(chip, active ? "border-accent/50 bg-accent/12 text-accent" : "border-border bg-bg/50 text-text hover:border-accent/50")}
          >
            <span className="truncate">{shot.name}</span>
          </button>
        );
      })}
      {selected && (
        <button
          type="button"
          title="Put the scene in the input to change it for this picture only"
          onClick={() => {
            selectShot(null);
            onDraft(withShot(draft, selected));
          }}
          className={cx(chip, quiet)}
        >
          Edit text
        </button>
      )}
      <button
        type="button"
        onClick={() => openNewShot(typed ? withShot(typed, selected) : "", typed ? () => onDraft("") : undefined)}
        className={cx(chip, "border-dashed border-border text-muted hover:text-text")}
      >
        <PlusIcon width={12} height={12} />
        {typed ? "Save as shot" : "New shot"}
      </button>
      {shots.length > 0 && (
        <button type="button" onClick={openShots} className={cx(chip, quiet)}>
          Manage shots
        </button>
      )}
    </div>
  );
}
