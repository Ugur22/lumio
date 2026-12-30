// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { useNotifications } from "./store/notifications";
import { useStream } from "./store/stream";
import { json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "./test/helpers";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  vi.stubGlobal("scrollTo", () => undefined);
  Element.prototype.scrollTo = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useStream.getState().clearAll();
  useNotifications.getState().clear();
});

interface FakeChat {
  id: string;
  title: string;
  updated: string;
  pinned: boolean;
  archived: boolean;
  archived_at: string | null;
  messages: { role: "user" | "assistant"; content: string; images: []; sources: [] }[];
}

function setupApp(initial: FakeChat[]) {
  const chats = initial.map((c) => ({ ...c }));
  const summaryOf = (c: FakeChat) => ({
    id: c.id,
    title: c.title,
    updated: c.updated,
    message_count: c.messages.length,
    pinned: c.pinned,
    archived: c.archived,
    archived_at: c.archived_at,
  });

  mockFetch((url, init) => {
    const path = String(url);
    if (path.endsWith("/trial")) return json({ enrolled: false });
    if (path.endsWith("/profiles")) return json({ active: "a", profiles: [{ id: "a", name: "a", managed: false }] });
    if (path === "/api/chats?archived=true") return json(chats.filter((c) => c.archived).map(summaryOf));
    if (path === "/api/chats") return json(chats.filter((c) => !c.archived).map(summaryOf));
    const archiveMatch = /^\/api\/chats\/([^/]+)\/archive$/.exec(path);
    if (archiveMatch && init?.method === "PUT") {
      const target = chats.find((c) => c.id === archiveMatch[1]);
      if (!target) return json({ detail: "Chat not found" }, 404);
      const body = JSON.parse(String(init.body)) as { archived: boolean };
      target.archived = body.archived;
      target.archived_at = body.archived ? new Date().toISOString() : null;
      if (body.archived) target.pinned = false;
      return json(target);
    }
    const chatMatch = /^\/api\/chats\/([^/]+)$/.exec(path);
    if (chatMatch) {
      const target = chats.find((c) => c.id === chatMatch[1]);
      return target ? json(target) : json({ detail: "Chat not found" }, 404);
    }
    if (path.endsWith("/context")) {
      return json({ used: 0, window: 8192, source: "estimate", parts: { system: 0, bible: 0, lore: 0, summary: 0, history: 0 } });
    }
    return json({});
  });

  renderWithClient(<App />);
}

describe("Chat archiving flow", () => {
  it("archives an open chat, supports undo, previews archived chats from Settings, and restores in place", async () => {
    const user = userEvent.setup();
    setupApp([
      {
        id: "c1",
        title: "The Glass Harbor",
        updated: new Date().toISOString(),
        pinned: false,
        archived: false,
        archived_at: null,
        messages: [{ role: "user", content: "Open the harbor gate", images: [], sources: [] }],
      },
    ]);

    // Open the chat from the sidebar.
    await user.click(await screen.findByRole("button", { name: "The Glass Harbor" }));
    expect(await screen.findByText("Open the harbor gate")).toBeTruthy();

    // Archive it from the sidebar overflow menu.
    await user.click(screen.getByRole("button", { name: "More actions for The Glass Harbor" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));

    // It leaves the sidebar, resets the main view to blank, updates the Settings badge, and offers Undo.
    await waitFor(() => expect(screen.queryByRole("button", { name: "The Glass Harbor" })).toBeNull());
    expect(await screen.findByRole("heading", { name: "What shall we write?" })).toBeTruthy();
    expect(screen.getByText("1 archived")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("The Glass Harbor");

    // Clicking Undo restores it immediately.
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("button", { name: "The Glass Harbor" })).toBeTruthy();

    // Archive it again, then open Settings and click its title to preview read-only.
    await user.click(screen.getByRole("button", { name: "More actions for The Glass Harbor" }));
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "The Glass Harbor" })).toBeNull());

    await user.click(screen.getByRole("button", { name: /Settings/ }));
    await user.click(await screen.findByRole("button", { name: /^The Glass Harbor/ }));

    // Read-only view shows the archived bar instead of the composer.
    expect(await screen.findByText("This chat is archived.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();

    // Restoring from the inline bar brings back the composer and returns the chat to the sidebar.
    await user.click(screen.getByRole("button", { name: "Restore chat" }));
    await waitFor(() => expect(screen.queryByText("This chat is archived.")).toBeNull());
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "The Glass Harbor" })).toBeTruthy();
  });
});
