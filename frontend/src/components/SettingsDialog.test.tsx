// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { ChatSummary } from "../types";
import { SettingsDialog } from "./SettingsDialog";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const archivedChats: ChatSummary[] = [
  {
    id: "a1",
    title: "Draft 1 — Prologue",
    updated: "2026-12-20T10:00:00Z",
    message_count: 14,
    pinned: false,
    archived: true,
    archived_at: "2026-12-29T12:00:00Z",
  },
  {
    id: "a2",
    title: "River Dialects",
    updated: "2026-12-18T10:00:00Z",
    message_count: 1,
    pinned: false,
    archived: true,
    archived_at: "2026-12-25T12:00:00Z",
  },
];

function setup(items: ChatSummary[] = archivedChats) {
  const fns = {
    onClose: vi.fn(),
    onOpenChat: vi.fn(),
    onRestoreChat: vi.fn(),
    onDeleteChat: vi.fn(),
  };
  mockFetch((url) => (url === "/api/chats?archived=true" ? json(items) : json({}, 404)));
  renderWithClient(<SettingsDialog open {...fns} />);
  return fns;
}

describe("SettingsDialog", () => {
  it("shows an empty state when no chats are archived", async () => {
    setup([]);
    expect(await screen.findByText("No archived chats")).toBeTruthy();
    expect(screen.queryByRole("searchbox", { name: "Filter archived chats" })).toBeNull();
  });

  it("lists archived chats, filters them, and wires restore, open, and delete", async () => {
    const user = userEvent.setup();
    const { onClose, onOpenChat, onRestoreChat, onDeleteChat } = setup();

    expect(await screen.findByText("Draft 1 — Prologue")).toBeTruthy();
    expect(screen.getByText(/14 messages/)).toBeTruthy();
    expect(screen.getByText(/1 message ·/)).toBeTruthy();

    // Filtering narrows the list and shows a no-match note when empty.
    const filter = screen.getByRole("searchbox", { name: "Filter archived chats" });
    await user.type(filter, "River");
    expect(screen.queryByText("Draft 1 — Prologue")).toBeNull();
    expect(screen.getByText("River Dialects")).toBeTruthy();

    await user.clear(filter);
    await user.type(filter, "nonexistent");
    expect(screen.getByText(/No archived chats match/)).toBeTruthy();

    await user.clear(filter);
    await user.click(screen.getAllByRole("button", { name: "Restore" })[0]!);
    expect(onRestoreChat).toHaveBeenCalledWith(archivedChats[0]);

    await user.click(screen.getByRole("button", { name: "Delete River Dialects" }));
    expect(onDeleteChat).toHaveBeenCalledWith(archivedChats[1]);

    await user.click(screen.getByRole("button", { name: /^Draft 1 — Prologue/ }));
    expect(onOpenChat).toHaveBeenCalledWith("a1");
    expect(onClose).toHaveBeenCalled();
  });
});
