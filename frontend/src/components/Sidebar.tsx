import { animated, useSpring, useTransition } from "@react-spring/web";
import { useMemo, useState, type ReactNode } from "react";
import { useDrawerSwipe } from "../hooks/useDrawerSwipe";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useReducedMotion } from "../hooks/useReducedMotion";
import type { Theme } from "../hooks/useTheme";
import { useNotifications } from "../store/notifications";
import { useProposals } from "../store/proposals";
import { useSpoilers } from "../store/spoilers";
import { isActiveStream, useStream } from "../store/stream";
import type { ChatSummary } from "../types";
import { LocalBadge } from "./LocalBadge";
import { ChatIcon, ImageIcon, PlugIcon, LumioMark, PencilIcon, PinIcon, PinOffIcon, PlusIcon, SparklesIcon, TrashIcon } from "./icons";
import { APP_NAME } from "../lib/brand";
import { Button, PressButton, focusRing } from "./ui";
import { BottomSheet } from "./ui/BottomSheet";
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
  onDelete: (chat: ChatSummary) => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onVisuals?: () => void;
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

export function Sidebar({ chats, currentId, open, theme, onNew, onOpen, onPin, onRename, onDelete, onToggleTheme, onOpenSettings, onVisuals, onOpenChange }: Props) {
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

      {onVisuals && (
        <Button onClick={onVisuals} className="flex items-center justify-start gap-2 px-2.5 text-muted hover:text-text">
          <ImageIcon /> Visuals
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
              <ChatRow
                chat={row.chat}
                active={row.chat.id === currentId}
                onOpen={onOpen}
                onPin={onPin}
                onRename={onRename}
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

interface RowProps {
  chat: ChatSummary;
  active: boolean;
  onOpen: (id: string) => void;
  onPin?: (chat: ChatSummary) => void;
  onRename: (chat: ChatSummary) => void;
  onDelete: (chat: ChatSummary) => void;
  touch: boolean;
  onMore: (chat: ChatSummary) => void;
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

const iconBtn = `rounded-lg p-1.5 text-muted transition-colors duration-200 hover:bg-bubble ${focusRing}`;

function ChatRow({ chat, active, onOpen, onPin, onRename, onDelete, touch, onMore }: RowProps) {
  const streaming = useStream((s) => isActiveStream(s.streams[chat.id]));
  const proposing = useProposals((s) => Boolean(s.busy[chat.id]));
  const ready = useNotifications((s) => Boolean(s.unread[chat.id]));
  const busy = streaming || proposing;
  const pinned = Boolean(chat.pinned);
  return (
    <div
      className={`group relative mx-1 my-0.5 flex h-9 items-center gap-0.5 rounded-lg pl-1.5 max-[720px]:my-0 max-[720px]:h-11 max-[720px]:rounded-xl max-[720px]:pl-2 pr-1.5 transition-colors ${
        active ? "bg-border" : "hover:bg-bubble"
      }`}
    >
      <span aria-hidden="true" className={`h-5 w-[3px] flex-none rounded-full ${active ? "bg-accent" : "bg-transparent"}`} />
      {pinned ? (
        <PinIcon size={15} className="mx-1.5 flex-none text-accent" />
      ) : (
        <ChatIcon size={16} className={`mx-1.5 flex-none ${active || ready ? "text-accent" : "text-muted"}`} />
      )}
      <Button variant="bare"
        type="button"
        onClick={() => onOpen(chat.id)}
        title={chat.title}
        aria-current={active ? "page" : undefined}
        aria-busy={busy || undefined}
        className={`flex-1 truncate rounded text-left ${ready && !active ? "font-semibold text-text" : active ? "font-medium" : ""} ${focusRing}`}
      >
        {chat.title}
      </Button>
      {busy ? (
        <span
          aria-label="Generating"
          title="Generating…"
          className="mr-1.5 size-3 flex-none rounded-full border-2 border-accent/30 border-t-accent animate-spin motion-reduce:animate-none"
        />
      ) : ready ? (
        <span
          aria-label="Unread"
          title="Ready — not opened yet"
          className="unread-dot mr-1.5 size-2 flex-none rounded-full bg-accent"
        />
      ) : null}
      {touch ? (
        <PressButton
          type="button"
          aria-label={`Actions for ${chat.title}`}
          aria-haspopup="dialog"
          onClick={() => onMore(chat)}
          className={`grid size-11 flex-none place-items-center rounded-lg text-lg leading-none text-muted hover:bg-bubble ${focusRing}`}
        >
          <span aria-hidden="true">⋯</span>
        </PressButton>
      ) : (
      <div
        className={`flex items-center gap-0.5 transition-opacity duration-200 ease-out min-[721px]:absolute min-[721px]:inset-y-0 min-[721px]:right-0 min-[721px]:rounded-r-lg min-[721px]:bg-gradient-to-l min-[721px]:to-transparent min-[721px]:pl-10 min-[721px]:pr-1.5 min-[721px]:opacity-0 min-[721px]:group-hover:opacity-100 min-[721px]:group-focus-within:opacity-100 ${
          active ? "min-[721px]:from-border min-[721px]:from-55%" : "min-[721px]:from-bubble min-[721px]:from-55%"
        }`}
      >
        {onPin && (
          <PressButton
            type="button"
            aria-label={pinned ? `Unpin ${chat.title}` : `Pin ${chat.title}`}
            title={pinned ? "Unpin" : "Pin"}
            onClick={() => onPin(chat)}
            className={`${iconBtn} ${pinned ? "text-accent hover:text-text" : "hover:text-accent"}`}
          >
            {pinned ? <PinOffIcon width={15} height={15} /> : <PinIcon width={15} height={15} />}
          </PressButton>
        )}
        <PressButton
          type="button"
          aria-label={`Rename ${chat.title}`}
          title="Rename"
          onClick={() => onRename(chat)}
          className={`${iconBtn} hover:text-text`}
        >
          <PencilIcon width={15} height={15} />
        </PressButton>
        <PressButton
          type="button"
          aria-label={`Delete ${chat.title}`}
          title="Delete"
          onClick={() => onDelete(chat)}
          className={`${iconBtn} hover:text-warn-bar`}
        >
          <TrashIcon width={15} height={15} />
        </PressButton>
      </div>
      )}
    </div>
  );
}
