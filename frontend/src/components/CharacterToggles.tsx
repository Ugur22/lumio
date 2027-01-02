import { characterImageUrl } from "../api";
import type { Character } from "../types";
import { UserIcon } from "./icons";
import { focusRing } from "./ui";

interface Props {
  // `character` is missing while the library loads, or when the character was deleted since.
  items: { id: string; name: string; character?: Character }[];
  activeIds: string[];
  // The image provider takes reference photos, so each character's photos are sent along.
  references: boolean;
  disabled: boolean;
  onToggle: (id: string) => void;
}

// The characters of one picture, each of which can be left out of it.
export function CharacterToggles({ items, activeIds, references, disabled, onToggle }: Props) {
  if (items.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted">Character references (click to toggle for this picture)</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map(({ id, name, character }) => {
          const active = activeIds.includes(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onToggle(id)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-medium transition-colors ${
                active
                  ? "border-accent/50 bg-accent/10 text-accent"
                  : "border-border bg-surface text-muted line-through opacity-70"
              } ${focusRing}`}
            >
              {character?.images[0] ? (
                <img src={characterImageUrl(character.id, character.images[0].id)} alt="" className="size-4 rounded-full object-cover" />
              ) : (
                <UserIcon width={12} height={12} />
              )}
              <span>{name}</span>
              {character && references && <span className="text-[11px] opacity-75">({character.images.length})</span>}
            </button>
          );
        })}
      </div>
      {references && activeIds.length > 0 && (
        <p className="text-[11px] text-muted">
          Reference photos and an automatic likeness lock are prepended when generating—just describe the framing, pose, lighting, and setting.
        </p>
      )}
    </div>
  );
}
