// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch, renderWithClient, stubResizeObserver } from "../test/helpers";
import type { ChatSummary } from "../types";
import { Sidebar } from "./Sidebar";

const chat: ChatSummary = { id: "c1", title: "Dragon story", updated: new Date().toISOString() } as ChatSummary;

function stubPhone(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  stubResizeObserver();
}

function setup(over: { open?: boolean; chats?: ChatSummary[]; archivedCount?: number } = {}) {
  const fns = {
    onPin: vi.fn(),
    onRename: vi.fn(),
    onArchive: vi.fn(),
    onDelete: vi.fn(),
    onOpenChange: vi.fn(),
    onToggleTheme: vi.fn(),
    onOpenAppSettings: vi.fn(),
  };
  mockFetch(() => json({ images: 0, videos: 0 }));
  renderWithClient(
    <Sidebar
      chats={over.chats ?? [chat]}
      currentId={null}
      open={over.open ?? false}
      theme="light"
      archivedCount={over.archivedCount}
      onNew={() => undefined}
      onOpen={() => undefined}
      onOpenSettings={() => undefined}
      {...fns}
    />,
  );
  return fns;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Sidebar chat actions", () => {
  it("shows one more-actions button on a phone, whose sheet offers Rename, Archive, and Delete", async () => {
    stubPhone(true);
    const { onRename, onArchive, onDelete } = setup();
    expect(screen.queryByRole("button", { name: "Rename Dragon story" })).toBeNull();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Actions for Dragon story" }));
    await user.click(await screen.findByRole("button", { name: /rename/i }));
    expect(onRename).toHaveBeenCalledWith(chat);

    // The sheet slides out before it unmounts, and the page behind it stays inert until then.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Actions for Dragon story" }));
    await user.click(await screen.findByRole("button", { name: /archive/i }));
    expect(onArchive).toHaveBeenCalledWith(chat);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Actions for Dragon story" }));
    await user.click(await screen.findByRole("button", { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledWith(chat);
  });

  it("keeps hover Pin in-flow and moves Rename, Archive, and Delete into a desktop overflow menu", async () => {
    stubPhone(false);
    const { onPin, onRename, onArchive, onDelete, onOpenAppSettings } = setup({ archivedCount: 2 });
    const user = userEvent.setup();

    const pinBtn = await screen.findByRole("button", { name: "Pin Dragon story" });
    expect(screen.queryByRole("button", { name: "Rename Dragon story" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete Dragon story" })).toBeNull();
    expect(pinBtn.parentElement?.className).not.toContain("absolute");

    await user.click(pinBtn);
    expect(onPin).toHaveBeenCalledWith(chat);

    await user.click(screen.getByRole("button", { name: "More actions for Dragon story" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledWith(chat);

    await user.click(screen.getByRole("button", { name: "More actions for Dragon story" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(onArchive).toHaveBeenCalledWith(chat);

    // Right-clicking anywhere on the chat row opens the same action menu.
    fireEvent.contextMenu(screen.getByRole("button", { name: "Dragon story" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith(chat);

    await user.click(screen.getByRole("button", { name: /Settings/ }));
    expect(onOpenAppSettings).toHaveBeenCalled();
    expect(screen.getByText("2 archived")).toBeTruthy();
  });

  it("groups pinned chats in a Pinned section above chronological groups and offers unpin on phone", async () => {
    const pinnedChat: ChatSummary = {
      id: "c-pin",
      title: "Favorite prompt",
      updated: new Date(Date.now() - 10 * 86_400_000).toISOString(),
      message_count: 2,
      pinned: true,
      archived: false,
      archived_at: null,
    };
    const recentChat: ChatSummary = {
      id: "c-new",
      title: "Today chat",
      updated: new Date().toISOString(),
      message_count: 1,
      pinned: false,
      archived: false,
      archived_at: null,
    };

    stubPhone(false);
    const { onPin } = setup({ chats: [pinnedChat, recentChat] });
    const pinnedHeader = await screen.findByText("Pinned");
    const todayHeader = await screen.findByText("Today");
    expect(pinnedHeader.compareDocumentPosition(todayHeader) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Unpin Favorite prompt" }));
    expect(onPin).toHaveBeenCalledWith(pinnedChat);
    cleanup();

    stubPhone(true);
    const mobile = setup({ chats: [pinnedChat] });
    await userEvent.click(await screen.findByRole("button", { name: "Actions for Favorite prompt" }));
    await userEvent.click(await screen.findByRole("button", { name: /unpin chat/i }));
    expect(mobile.onPin).toHaveBeenCalledWith(pinnedChat);
  });
});

describe("Sidebar swipe", () => {
  const touch = (type: string, x: number, y = 100) =>
    fireEvent(document, Object.assign(new Event(type, { bubbles: true }), { touches: type === "touchend" ? [] : [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }] }));

  it("opens on an edge swipe and closes on a swipe left, on phones only", () => {
    stubPhone(true);
    const closed = setup();
    touch("touchstart", 5);
    touch("touchend", 120);
    expect(closed.onOpenChange).toHaveBeenCalledWith(true);
    cleanup();

    const opened = setup({ open: true });
    touch("touchstart", 200);
    touch("touchend", 100);
    expect(opened.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("ignores swipes on desktop", () => {
    stubPhone(false);
    const { onOpenChange } = setup();
    touch("touchstart", 5);
    touch("touchend", 120);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("Sidebar list", () => {
  it("keeps rows at full height so a long list scrolls instead of squeezing them", () => {
    stubPhone(true);
    setup();
    const row = screen.getByRole("navigation", { name: "Saved chats" }).firstElementChild;
    expect(row?.classList.contains("shrink-0")).toBe(true);
  });

  it("shows an empty state when there are no chats", () => {
    stubPhone(false);
    setup({ chats: [] });
    expect(screen.getByText("No chats yet")).toBeTruthy();
  });
});

describe("Sidebar theme switch", () => {
  it("shows the current theme and switches only when the other side is picked", async () => {
    stubPhone(false);
    const { onToggleTheme } = setup();
    expect(screen.getByRole("radio", { name: "Light" }).getAttribute("aria-checked")).toBe("true");
    await userEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(onToggleTheme).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(onToggleTheme).toHaveBeenCalledTimes(1);
  });
});
