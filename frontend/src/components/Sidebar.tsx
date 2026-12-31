import { animated, useSpring, useTransition } from "@react-spring/web";
import { useMemo, useState, type ReactNode } from "react";
import { useDrawerSwipe } from "../hooks/useDrawerSwipe";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useReducedMotion } from "../hooks/useReducedMotion";
import type { Theme } from "../hooks/useTheme";
import { useSpoilers } from "../store/spoilers";
import type { ChatSummary } from "../types";
import { LocalBadge } from "./LocalBadge";
import { MediaTotals } from "./MediaTotals";
import { ArchiveIcon, ChatIcon, GalleryIcon, ImageIcon, PlugIcon, LumioMark, PencilIcon, PinIcon, PinOffIcon, PlusIcon, SettingsIcon, SparklesIcon, TrashIcon, UsersIcon } from "./icons";
import { APP_NAME } from "../lib/brand";
import { Button, PressButton, focusRing } from "./ui";
import { BottomSheet } from "./ui/BottomSheet";
import { SidebarRow } from "./SidebarRow";
import { ThemeSwitch } from "./ThemeSwitch";
import { UserMenu } from "./UserMenu";

interface Props {
  chats: ChatSummary[];
  currentId: string | null;
  open: boolean;
  theme: Theme;
  onNew: () => void;
  onOpen: (id: string) => void;
  onPin?: (chat: ChatSummary) => void;
  onRename: (chat: ChatSummary) => void;
  onArchive?: (chat: ChatSummary) => void;
  onDelete: (chat: ChatSummary) => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenAppSettings?: () => void;
  archivedCount?: number;
  onGallery?: () => void;
  onVisuals?: () => void;
  onCharacters?: () => void;
  // Swipe gestures open and close the drawer without going through a button.
  onOpenChange: (open: boolean) => void;
}

type Row =
  | { key: string; kind: "header"; label: string; pinned?: boolean }
  | { key: string; kind: "chat"; chat: ChatSummary };

const HEADER_HEIGHT = 30;
const CHAT_HEIGHT = 40;
// The phone row is a 44px touch target with no vertical margin.
const CHAT_HEIGHT_TOUCH = 44;

const DAY = 86_400_000;

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function groupLabel(iso: string, today: number) {
  const t = startOfDay(new Date(iso));
  if (t >= today) return "Today";
  if (t >= today - DAY) return "Yesterday";
  if (t >= today - 7 * DAY) return "Previous 7 days";
  return "Older";
}

// Pinned chats stay anchored at the top in pin order; unpinned chats follow newest-first by date group.
function toRows(chats: ChatSummary[]): Row[] {
  const today = startOfDay(new Date());
  const rows: Row[] = [];
  const pinned = chats.filter((c) => c.pinned);
  const unpinned = chats.filter((c) => !c.pinned);

  if (pinned.length > 0) {
    rows.push({ key: "header-Pinned", kind: "header", label: "Pinned", pinned: true });
    for (const chat of pinned) rows.push({ key: chat.id, kind: "chat", chat });
  }

  let last = "";
  for (const chat of unpinned) {
    const label = groupLabel(chat.updated, today);
    if (label !== last) {
      rows.push({ key: `header-${label}`, kind: "header", label });
      last = label;
    }
    rows.push({ key: chat.id, kind: "chat", chat });
  }
  return rows;
}

export function Sidebar({ chats, currentId, open, theme, onNew, onOpen, onPin, onRename, onArchive, onDelete, onToggleTheme, onOpenSettings, onOpenAppSettings, archivedCount = 0, onGallery, onVisuals, onCharacters, onOpenChange }: Props) {
  const mobile = useMediaQuery("(max-width: 720px)");
  const calm = useReducedMotion();
  const slide = useSpring({ x: mobile && !open ? -105 : 0, immediate: calm, config: { tension: 300, friction: 32 } });
  useDrawerSwipe(mobile, open, onOpenChange);
  const [menuFor, setMenuFor] = useState<ChatSummary | null>(null);
  const chatHeight = mobile ? CHAT_HEIGHT_TOUCH : CHAT_HEIGHT;

  const rows = useMemo(() => toRows(chats), [chats]);
  const transitions = useTransition(rows, {
    keys: (row) => row.key,
    from: { opacity: 0, height: 0, x: -14 },
    enter: (row) => ({ opacity: 1, height: row.kind === "header" ? HEADER_HEIGHT : chatHeight, x: 0 }),
    update: (row) => ({ height: row.kind === "header" ? HEADER_HEIGHT : chatHeight }),
    leave: { opacity: 0, height: 0, x: -14 },
    // Tweening height relayouts the whole list every frame; on phones rows fade and slide, then snap to size.
    immediate: (key) => mobile && key === "height",
    trail: 18,
    config: { tension: 320, friction: 30 },
  });

  return (
    <>
    <animated.aside
      style={mobile ? { transform: slide.x.to((v) => `translateX(${v}%)`) } : undefined}
      className="flex w-[264px] flex-none flex-col gap-3 border-r border-border bg-panel p-3 max-[720px]:fixed max-[720px]:inset-y-0 max-[720px]:left-0 max-[720px]:z-20 max-[720px]:shadow-lift max-[720px]:pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] max-[720px]:pl-[calc(0.75rem+env(safe-area-inset-left,0px))] max-[720px]:pt-[calc(0.75rem+env(safe-area-inset-top,0px))]"
    >
      <div className="flex items-center gap-2.5 px-1.5 pt-1">
        <LumioMark size={30} />
        <span className="font-display text-lg font-semibold">{APP_NAME}</span>
        <LocalBadge />
      </div>

      <PressButton
        type="button"
        onClick={onNew}
        hover={1}
        press={0.985}
        className={`flex items-center gap-2 rounded-lg bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] px-2.5 py-2 font-semibold text-accent transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] motion-reduce:transition-none max-[720px]:min-h-12 ${focusRing} focus-visible:outline-offset-2`}
      >
        <PlusIcon strokeWidth={2.2} /> New chat
      </PressButton>

      {onGallery && (
        <Button onClick={onGallery} className="flex items-center justify-start gap-2 px-2.5 text-muted hover:text-text max-[720px]:min-h-11">
          <GalleryIcon /> Gallery
        </Button>
      )}
      {onVisuals && (
        <Button onClick={onVisuals} className="flex items-center justify-start gap-2 px-2.5 text-muted hover:text-text max-[720px]:min-h-11">
          <ImageIcon /> Visuals
        </Button>
      )}
      {onCharacters && (
        <Button onClick={onCharacters} className="flex items-center justify-start gap-2 px-2.5 text-muted hover:text-text max-[720px]:min-h-11">
          <UsersIcon /> Characters
        </Button>
      )}

      <nav aria-label="Saved chats" className="-mx-1 flex flex-1 flex-col overflow-y-auto">
        {transitions((style, row) => (
          <animated.div
            style={{ opacity: style.opacity, height: style.height, x: style.x }}
            className="shrink-0 overflow-hidden"
          >
            {row.kind === "header" ? (
              <div className="flex h-[30px] items-end gap-1.5 px-3.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
                {row.pinned && <PinIcon width={11} height={11} className="mb-[2px] text-accent" />}
                {row.label}
              </div>
            ) : (
              <SidebarRow
                chat={row.chat}
                active={row.chat.id === currentId}
                onOpen={onOpen}
                onPin={onPin}
                onRename={onRename}
                onArchive={onArchive}
                onDelete={onDelete}
                touch={mobile}
                onMore={setMenuFor}
              />
            )}
          </animated.div>
        ))}
        {rows.length === 0 && (
          <div className="mt-10 flex flex-col items-center gap-2.5 text-muted">
            <ChatIcon size={28} />
            <p>No chats yet</p>
          </div>
        )}
      </nav>

      <div className="flex flex-col gap-2 max-[720px]:gap-0 max-[720px]:border-t max-[720px]:border-border max-[720px]:pt-1.5">
        <SpoilerToggle />
        {onOpenAppSettings && (
          <PressButton
            type="button"
            onClick={onOpenAppSettings}
            press={0.97}
            className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-bubble hover:text-text max-[720px]:min-h-11 max-[720px]:px-2 max-[720px]:text-[15px] ${focusRing}`}
          >
            <span className="flex items-center gap-2">
              <SettingsIcon width={16} height={16} />
              Settings
            </span>
            {archivedCount > 0 && (
              <span className="rounded-full bg-bubble px-1.5 py-px text-[11px] font-medium tabular-nums text-muted">
                {archivedCount} archived
              </span>
            )}
          </PressButton>
        )}
        <div className="flex items-center justify-between gap-2">
          <PressButton
            type="button"
            onClick={onOpenSettings}
            press={0.97}
            className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-muted hover:bg-bubble hover:text-text max-[720px]:min-h-11 max-[720px]:px-2 max-[720px]:text-[15px] ${focusRing}`}
          >
            <PlugIcon /> Providers
          </PressButton>
          <ThemeSwitch theme={theme} onToggle={onToggleTheme} />
        </div>

        {/* The menu lives in its own component; widen its buttons here so every drawer target is 44px on a phone. */}
        <div className="max-[720px]:[&_button]:min-h-11">
          <UserMenu />
        </div>
        <MediaTotals onOpen={onGallery} />
      </div>
    </animated.aside>
    <BottomSheet open={menuFor !== null} onClose={() => setMenuFor(null)} title={menuFor?.title ?? "Chat"}>
      <div className="flex flex-col">
        {onPin && (
          <SheetAction
            onClick={() => {
              const chat = menuFor;
              setMenuFor(null);
              if (chat) onPin(chat);
            }}
          >
            {menuFor?.pinned ? (
              <>
                <PinOffIcon width={18} height={18} /> Unpin chat
              </>
            ) : (
              <>
                <PinIcon width={18} height={18} /> Pin chat
              </>
            )}
          </SheetAction>
        )}
        <SheetAction
          onClick={() => {
            const chat = menuFor;
            setMenuFor(null);
            if (chat) onRename(chat);
          }}
        >
          <PencilIcon width={18} height={18} /> Rename
        </SheetAction>
        {onArchive && (
          <SheetAction
            onClick={() => {
              const chat = menuFor;
              setMenuFor(null);
              if (chat) onArchive(chat);
            }}
          >
            <ArchiveIcon width={18} height={18} /> Archive
          </SheetAction>
        )}
        <SheetAction
          danger
          onClick={() => {
            const chat = menuFor;
            setMenuFor(null);
            if (chat) onDelete(chat);
          }}
        >
          <TrashIcon width={18} height={18} /> Delete
        </SheetAction>
      </div>
    </BottomSheet>
    </>
  );
}

function SpoilerToggle() {
  const enabled = useSpoilers((s) => s.enabled);
  const toggle = useSpoilers((s) => s.toggleEnabled);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      title="Veil newly generated images and videos until tapped"
      onClick={toggle}
      className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-bubble hover:text-text max-[720px]:min-h-11 max-[720px]:px-2 max-[720px]:text-[15px] ${focusRing}`}
    >
      <span className="flex items-center gap-2">
        <SparklesIcon width={16} height={16} className={enabled ? "text-accent" : "text-muted"} />
        Blur new media
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-5 w-9 flex-none items-center rounded-full border transition-colors duration-200 ${
          enabled ? "border-accent bg-accent" : "border-border bg-bubble"
        }`}
      >
        <span
          className={`size-3.5 rounded-full bg-surface shadow-sm transition-transform duration-200 ${
            enabled ? "translate-x-[18px]" : "translate-x-[2px]"
          }`}
        />
      </span>
    </button>
  );
}

function SheetAction({ danger, onClick, children }: { danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button
      variant="bare"
      type="button"
      onClick={onClick}
      className={`flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left hover:bg-bubble ${danger ? "text-warn-bar" : ""} ${focusRing}`}
    >
      {children}
    </Button>
  );
}
