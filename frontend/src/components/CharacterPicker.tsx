import { Popover, PopoverButton, PopoverPanel } from "@headlessui/react";
import { characterImageUrl } from "../api";
import type { Character } from "../types";
import { CheckIcon, CloseIcon, LockIcon, PinIcon, PlusIcon, UserIcon, UsersIcon } from "./icons";
import { Tip, toolBase, toolGhost, toolOn } from "./ComposerParts";
import { BottomSheet, Button, focusRing } from "./ui";

interface ChipsProps {
  characters: Character[];
  pinnedIds: string[];
  pickedIds: string[];
  onUnpin: (id: string) => void;
  onUnpick: (id: string) => void;
  locksFace?: boolean;
}

export function ActiveCharacterChips({ characters, pinnedIds, pickedIds, onUnpin, onUnpick, locksFace = false }: ChipsProps) {
  const byId = new Map(characters.map((c) => [c.id, c]));
  const pinned = pinnedIds.map((id) => byId.get(id)).filter((c): c is Character => Boolean(c));
  const pickedOnly = pickedIds
    .filter((id) => !pinnedIds.includes(id))
    .map((id) => byId.get(id))
    .filter((c): c is Character => Boolean(c));
  if (pinned.length === 0 && pickedOnly.length === 0) return null;

  return (
    <div aria-label="Active characters" className="mb-1.5 flex flex-wrap items-center gap-1.5 px-1">
      {pinned.map((c) => (
        <span
          key={`pin-${c.id}`}
          title={`${c.name} is pinned to this chat`}
          className="inline-flex items-center gap-1.5 rounded-full border border-accent/35 bg-accent/10 py-0.5 pl-1 pr-1.5 text-xs font-medium text-accent"
        >
          <Avatar char={c} />
          <PinIcon width={11} height={11} />
          <span className="max-w-[9rem] truncate">{c.name}</span>
          {locksFace && c.images.length > 0 && <FaceLocked name={c.name} />}
          <button
            type="button"
            aria-label={`Unpin ${c.name} from chat`}
            onClick={() => onUnpin(c.id)}
            className={`grid size-4 place-items-center rounded-full hover:bg-accent/20 ${focusRing}`}
          >
            <CloseIcon width={11} height={11} />
          </button>
        </span>
      ))}
      {pickedOnly.map((c) => (
        <span
          key={`pick-${c.id}`}
          title={`${c.name} will be used for this message`}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bubble py-0.5 pl-1 pr-1.5 text-xs font-medium text-text"
        >
          <Avatar char={c} />
          <span className="max-w-[9rem] truncate">{c.name}</span>
          {locksFace && c.images.length > 0 && <FaceLocked name={c.name} />}
          <button
            type="button"
            aria-label={`Remove ${c.name} from message`}
            onClick={() => onUnpick(c.id)}
            className={`grid size-4 place-items-center rounded-full text-muted hover:bg-surface hover:text-text ${focusRing}`}
          >
            <CloseIcon width={11} height={11} />
          </button>
        </span>
      ))}
    </div>
  );
}

function FaceLocked({ name }: { name: string }) {
  return (
    <span
      title={`New pictures of ${name} get their photos, a "same face" instruction and their Appearance text automatically. No need to type it.`}
      className="inline-flex items-center gap-1 font-normal opacity-80"
    >
      <LockIcon width={10} height={10} />
      Face and look locked
    </span>
  );
}

interface ListProps {
  characters: Character[];
  pinnedIds: string[];
  pickedIds: string[];
  onTogglePick: (id: string) => void;
  onTogglePin: (id: string) => void;
  onManage: () => void;
  onClose?: () => void;
}

export function CharacterPickerList({
  characters,
  pinnedIds,
  pickedIds,
  onTogglePick,
  onTogglePin,
  onManage,
  onClose,
}: ListProps) {
  if (characters.length === 0) {
    return (
      <div className="space-y-2.5 px-1 py-2 text-xs text-muted">
        <p>Save a character with personality, lore, and reference photos to keep them consistent across chats and images.</p>
        <Button
          type="button"
          variant="secondary"
          className="inline-flex w-full items-center justify-center gap-1.5 text-xs"
          onClick={() => {
            onClose?.();
            onManage();
          }}
        >
          <PlusIcon width={14} height={14} /> Create a character
        </Button>
      </div>
    );
  }

  return (
    <>
      <p className="mb-2 px-1 text-[11px] leading-snug text-muted">
        Select for this message, or pin to keep across this chat.
      </p>
      <ul className="max-h-60 space-y-1 overflow-y-auto">
        {characters.map((c) => {
          const isPinned = pinnedIds.includes(c.id);
          const isPicked = pickedIds.includes(c.id);
          const active = isPinned || isPicked;
          return (
            <li key={c.id} className="flex items-center gap-1">
              <button
                type="button"
                aria-pressed={active}
                onClick={() => (isPinned ? onTogglePin(c.id) : onTogglePick(c.id))}
                className={`flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                  active ? "bg-accent/12 text-text" : "hover:bg-bubble"
                } ${focusRing}`}
              >
                <Avatar char={c} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.name}</span>
                  <span className="block text-[11px] text-muted">
                    {isPinned ? "Pinned to chat" : isPicked ? "This message" : `${c.images.length} ${c.images.length === 1 ? "photo" : "photos"}`}
                  </span>
                </span>
                {active && <CheckIcon width={14} height={14} className="flex-none text-accent" />}
              </button>
              <button
                type="button"
                aria-pressed={isPinned}
                aria-label={isPinned ? `Unpin ${c.name} from chat` : `Pin ${c.name} to chat`}
                title={isPinned ? "Unpin from this chat" : "Pin to this chat"}
                onClick={() => onTogglePin(c.id)}
                className={`grid size-8 flex-none place-items-center rounded-lg transition-colors ${
                  isPinned ? "bg-accent/15 text-accent" : "text-muted hover:bg-bubble hover:text-text"
                } ${focusRing}`}
              >
                <PinIcon width={14} height={14} />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

interface PickerProps extends Omit<ListProps, "onClose"> {
  locked: boolean;
  // "down" opens beneath the centred blank-chat composer; "up" opens above a bottom-docked composer.
  placement?: "up" | "down";
  // Show the "Characters" label alongside the icon on large screens.
  showLabel?: boolean;
}

export function CharacterPickerButton({
  characters,
  pinnedIds,
  pickedIds,
  locked,
  placement = "up",
  showLabel = false,
  onTogglePick,
  onTogglePin,
  onManage,
}: PickerProps) {
  const activeCount = new Set([...pinnedIds, ...pickedIds]).size;

  return (
    <Popover className="group/tip flex-none">
      {({ open, close }) => (
        <>
          <PopoverButton
            disabled={locked}
            aria-label={activeCount > 0 ? `Characters (${activeCount} active)` : "Characters"}
            aria-describedby={open ? undefined : "characters-tip"}
            className={`${toolBase} disabled:cursor-not-allowed disabled:opacity-50 ${
              showLabel
                ? `gap-1.5 px-2.5 ${activeCount > 0 || open ? toolOn : "border-border/80 bg-bg/50 text-muted hover:border-border hover:bg-bubble hover:text-text"}`
                : activeCount > 0
                  ? `gap-1 px-2 ${toolOn}`
                  : open
                    ? `w-8 ${toolOn}`
                    : `w-8 ${toolGhost}`
            }`}
          >
            <UsersIcon size={15} />
            {showLabel && <span className="hidden text-[13px] font-medium min-[860px]:inline">Characters</span>}
            {activeCount > 0 && (
              <span className={showLabel ? "grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[11px] font-semibold leading-4 text-white" : "text-[12px] font-semibold tabular-nums leading-none"}>
                {activeCount}
              </span>
            )}
          </PopoverButton>
          {!open && (
            <Tip id="characters-tip" title="Characters">
              Pin saved characters to this chat or pick one for this message to keep their personality, lore, and look consistent.
            </Tip>
          )}
          <PopoverPanel
            className={`absolute left-0 z-40 w-[min(18.5rem,calc(100vw-2rem))] rounded-2xl border border-border/90 bg-surface p-3 text-left shadow-lift ${
              placement === "down" ? "top-full mt-2" : "bottom-full mb-2"
            }`}
          >
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Characters</span>
              <Button
                type="button"
                variant="link"
                className="text-xs"
                onClick={() => {
                  close();
                  onManage();
                }}
              >
                Manage library
              </Button>
            </div>
            <CharacterPickerList
              characters={characters}
              pinnedIds={pinnedIds}
              pickedIds={pickedIds}
              onTogglePick={onTogglePick}
              onTogglePin={onTogglePin}
              onManage={onManage}
              onClose={close}
            />
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
}

interface SheetProps extends Omit<ListProps, "onClose"> {
  open: boolean;
  onClose: () => void;
}

export function CharacterPickerSheet({ open, onClose, ...rest }: SheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title="Characters" eyebrow>
      <div className="space-y-3 pb-1">
        <CharacterPickerList {...rest} onClose={onClose} />
        <div className="flex justify-end border-t border-border pt-2">
          <Button
            type="button"
            variant="link"
            className="text-sm"
            onClick={() => {
              onClose();
              rest.onManage();
            }}
          >
            Manage library
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}

function Avatar({ char, size = "sm" }: { char: Character; size?: "sm" | "md" }) {
  const box = size === "md" ? "size-7" : "size-4";
  const icon = size === "md" ? 14 : 10;
  if (char.images[0]) {
    return (
      <img
        src={characterImageUrl(char.id, char.images[0].id)}
        alt=""
        className={`${box} flex-none rounded-full object-cover`}
      />
    );
  }
  return (
    <span className={`grid ${box} flex-none place-items-center rounded-full bg-surface text-muted`}>
      <UserIcon width={icon} height={icon} />
    </span>
  );
}
