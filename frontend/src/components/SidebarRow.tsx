import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { useRef } from "react";
import { useNotifications } from "../store/notifications";
import { useProposals } from "../store/proposals";
import { isActiveStream, useStream } from "../store/stream";
import type { ChatSummary } from "../types";
import { ArchiveIcon, ChatIcon, MoreIcon, PencilIcon, PinIcon, PinOffIcon, TrashIcon } from "./icons";
import { Button, PressButton, focusRing } from "./ui";

export interface SidebarRowProps {
  chat: ChatSummary;
  active: boolean;
  onOpen: (id: string) => void;
  onPin?: (chat: ChatSummary) => void;
  onRename: (chat: ChatSummary) => void;
  onArchive?: (chat: ChatSummary) => void;
  onDelete: (chat: ChatSummary) => void;
  touch: boolean;
  onMore: (chat: ChatSummary) => void;
}

const iconBtn = `grid size-[26px] flex-none place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-bubble ${focusRing}`;

export function SidebarRow({ chat, active, onOpen, onPin, onRename, onArchive, onDelete, touch, onMore }: SidebarRowProps) {
  const streaming = useStream((s) => isActiveStream(s.streams[chat.id]));
  const proposing = useProposals((s) => Boolean(s.busy[chat.id]));
  const ready = useNotifications((s) => Boolean(s.unread[chat.id]));
  const busy = streaming || proposing;
  const pinned = Boolean(chat.pinned);
  const menuBtnRef = useRef<HTMLButtonElement>(null);

  return (
    <div
      onContextMenu={(e) => {
        if (touch) return;
        e.preventDefault();
        const btn = menuBtnRef.current;
        if (btn && btn.getAttribute("aria-expanded") !== "true") {
          btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        }
      }}
      className={`group relative mx-1 my-0.5 flex h-9 items-center gap-0.5 rounded-lg pl-1.5 pr-1 max-[720px]:my-0 max-[720px]:h-11 max-[720px]:rounded-xl max-[720px]:pl-2 max-[720px]:pr-1.5 transition-colors ${
        active ? "bg-border" : "hover:bg-bubble"
      }`}
    >
      <span aria-hidden="true" className={`h-5 w-[3px] flex-none rounded-full ${active ? "bg-accent" : "bg-transparent"}`} />
      {pinned ? (
        <PinIcon size={15} className="mx-1.5 flex-none text-accent" />
      ) : (
        <ChatIcon size={16} className={`mx-1.5 flex-none ${active || ready ? "text-accent" : "text-muted"}`} />
      )}
      <Button
        variant="bare"
        type="button"
        onClick={() => onOpen(chat.id)}
        title={chat.title}
        aria-current={active ? "page" : undefined}
        aria-busy={busy || undefined}
        className={`min-w-0 flex-1 truncate rounded py-1 text-left ${ready && !active ? "font-semibold text-text" : active ? "font-medium" : ""} ${focusRing}`}
      >
        {chat.title}
      </Button>
      {busy ? (
        <span
          aria-label="Generating"
          title="Generating…"
          className="mx-1 size-3 flex-none rounded-full border-2 border-accent/30 border-t-accent animate-spin motion-reduce:animate-none"
        />
      ) : ready ? (
        <span
          aria-label="Unread"
          title="Ready — not opened yet"
          className="unread-dot mx-1 size-2 flex-none rounded-full bg-accent"
        />
      ) : null}
      {touch ? (
        <PressButton
          type="button"
          aria-label={`Actions for ${chat.title}`}
          aria-haspopup="dialog"
          onClick={() => onMore(chat)}
          className={`grid size-11 flex-none place-items-center rounded-lg text-muted hover:bg-bubble ${focusRing}`}
        >
          <MoreIcon size={18} />
        </PressButton>
      ) : (
        /* In-flow flex slot (never overlaid on top of the title) so every visible title pixel stays clickable. */
        <Menu as="div" className="flex flex-none items-center">
          {({ open }) => (
            <>
              <div
                className={`flex items-center gap-0.5 transition-opacity duration-150 ${
                  open
                    ? "pointer-events-auto w-auto overflow-visible opacity-100"
                    : "pointer-events-none w-0 overflow-hidden opacity-0 group-hover:pointer-events-auto group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:w-auto group-focus-within:overflow-visible group-focus-within:opacity-100"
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
                    {pinned ? <PinOffIcon size={14} /> : <PinIcon size={14} />}
                  </PressButton>
                )}
                <MenuButton
                  ref={menuBtnRef}
                  aria-label={`More actions for ${chat.title}`}
                  title="More actions"
                  className={`${iconBtn} hover:text-text data-[open]:bg-bubble data-[open]:text-text`}
                >
                  <MoreIcon size={15} />
                </MenuButton>
              </div>
              <MenuItems
                anchor="bottom end"
                modal={false}
                className="z-[60] w-44 rounded-xl border border-border bg-surface p-1 text-[13px] text-text shadow-lift [--anchor-gap:4px] focus:outline-none"
              >
                {onPin && (
                  <MenuItem>
                    <button
                      type="button"
                      onClick={() => onPin(chat)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-text data-[focus]:bg-bubble"
                    >
                      {pinned ? <PinOffIcon size={14} className="text-muted" /> : <PinIcon size={14} className="text-muted" />}
                      {pinned ? "Unpin chat" : "Pin chat"}
                    </button>
                  </MenuItem>
                )}
                <MenuItem>
                  <button
                    type="button"
                    onClick={() => onRename(chat)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-text data-[focus]:bg-bubble"
                  >
                    <PencilIcon size={14} className="text-muted" />
                    Rename
                  </button>
                </MenuItem>
                {onArchive && (
                  <MenuItem>
                    <button
                      type="button"
                      onClick={() => onArchive(chat)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-text data-[focus]:bg-bubble"
                    >
                      <ArchiveIcon size={14} className="text-muted" />
                      Archive
                    </button>
                  </MenuItem>
                )}
                <div className="my-1 border-t border-border/70" />
                <MenuItem>
                  <button
                    type="button"
                    onClick={() => onDelete(chat)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-warn-bar data-[focus]:bg-warn-bg"
                  >
                    <TrashIcon size={14} />
                    Delete
                  </button>
                </MenuItem>
              </MenuItems>
            </>
          )}
        </Menu>
      )}
    </div>
  );
}
