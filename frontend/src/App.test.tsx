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

function view(profiles: unknown, trial: unknown) {
  mockFetch((url) => {
    if (url.endsWith("/trial")) return json(trial);
    if (url.includes("/profiles")) return json(profiles);
    if (url.includes("/chats")) return json([]);
    return json({});
  });
  return renderWithClient(<App />);
}
const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

describe("App without a provider", () => {
  it("locks the composer and hides the starters and the story line", async () => {
    view({ active: null, profiles: [] }, { enrolled: false });
    await screen.findByRole("heading", { name: "Connect a provider to start chatting" });
    expect(box().disabled).toBe(true);
    expect(box().placeholder).toBe("Add a provider to start chatting");
    expect(screen.queryByText("Open a story")).toBeNull();
    expect(screen.queryByRole("button", { name: "Set up your story" })).toBeNull();
  });

  it("keeps the composer and starters once a provider exists", async () => {
    view({ active: "a", profiles: [{ id: "a", name: "a", managed: false }] }, { enrolled: false });
    await screen.findByRole("heading", { name: "What shall we write?" });
    await vi.waitFor(() => expect(screen.getByText("Open a story")).toBeTruthy());
    expect(box().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Set up your story" })).toBeTruthy();
  });
});

describe("App concurrent chats", () => {
  it("lets the user start a second chat and send while the first is still generating", async () => {
    let createdCount = 0;
    const chats: { id: string; title: string; updated: string; messages: unknown[] }[] = [];
    const streams: Record<string, ReadableStreamDefaultController<Uint8Array>> = {};
    mockFetch((url, init) => {
      const path = String(url);
      if (path.endsWith("/trial")) return json({ enrolled: false });
      if (path.endsWith("/profiles")) return json({ active: "a", profiles: [{ id: "a", name: "a", managed: false }] });
      if (path === "/api/chats" && init?.method === "POST") {
        const id = `c${++createdCount}`;
        const created = { id, title: `Chat ${id}`, updated: new Date().toISOString(), messages: [] };
        chats.unshift(created);
        return json(created, 201);
      }
      if (path === "/api/chats") return json(chats);
      const msgMatch = /\/api\/chats\/(c\d+)\/messages$/.exec(path);
      if (msgMatch) {
        const id = msgMatch[1]!;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              streams[id] = c;
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      const chatMatch = /\/api\/chats\/(c\d+)$/.exec(path);
      if (chatMatch) return json(chats.find((c) => c.id === chatMatch[1]) ?? { id: chatMatch[1], title: "t", messages: [] });
      if (path.endsWith("/context")) return json({ used: 0, window: 8192, source: "estimate", parts: { system: 0, bible: 0, lore: 0, summary: 0, history: 0 } });
      return json({});
    });

    const user = userEvent.setup();
    renderWithClient(<App />);
    await screen.findByRole("heading", { name: "What shall we write?" });

    await user.type(box(), "draw a dragon");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(streams.c1).toBeDefined());
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();

    // Opening a new chat gives a fresh, unlocked composer while c1 keeps generating in the sidebar.
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
    expect(screen.getByLabelText("Generating")).toBeTruthy();

    await user.type(box(), "draw a castle");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(streams.c2).toBeDefined());
    expect(screen.getAllByLabelText("Generating")).toHaveLength(2);

    // When c1 finishes in the background while viewing c2, a subtle toast appears and clicking it jumps to c1.
    const enc = new TextEncoder();
    const done1 = {
      id: "c1",
      title: "Dragon story",
      updated: new Date().toISOString(),
      messages: [
        { role: "user", content: "draw a dragon", sources: [], images: [] },
        { role: "assistant", content: "Here is your dragon.", images: [{ id: "img1", media_type: "image/png" }], videos: [] },
      ],
      usage: null,
      context: { used: 100, window: 8192, source: "estimate", parts: { system: 50, bible: 0, lore: 0, summary: 0, history: 50 } },
    };
    chats[chats.findIndex((c) => c.id === "c1")] = done1;
    streams.c1!.enqueue(enc.encode(`event: done\ndata: ${JSON.stringify(done1)}\n\n`));
    streams.c1!.close();

    const toastBtn = await screen.findByRole("button", { name: /Dragon story · Image ready/ });
    expect(toastBtn).toBeTruthy();
    expect(screen.getByLabelText("Unread")).toBeTruthy();
    expect(document.title).toBe("(1) Local · Lumio");

    await user.click(toastBtn);
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Dragon story"));
    expect(screen.queryByRole("button", { name: /Dragon story · Image ready/ })).toBeNull();
    expect(screen.queryByLabelText("Unread")).toBeNull();
    expect(document.title).toBe("Local · Lumio");
  });

  it("shows (1) in the tab title when the active chat finishes while the tab is hidden and clears it on return", async () => {
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    const chats: { id: string; title: string; updated: string; messages: unknown[] }[] = [];
    mockFetch((url, init) => {
      const path = String(url);
      if (path.endsWith("/trial")) return json({ enrolled: false });
      if (path.endsWith("/profiles")) return json({ active: "a", profiles: [{ id: "a", name: "a", managed: false }] });
      if (path === "/api/chats" && init?.method === "POST") {
        const created = { id: "c1", title: "Chat c1", updated: new Date().toISOString(), messages: [] };
        chats.unshift(created);
        return json(created, 201);
      }
      if (path === "/api/chats") return json(chats);
      if (path === "/api/chats/c1/messages") {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              stream = c;
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      if (path === "/api/chats/c1") return json(chats[0] ?? { id: "c1", title: "Chat c1", messages: [] });
      if (path.endsWith("/context")) return json({ used: 0, window: 8192, source: "estimate", parts: { system: 0, bible: 0, lore: 0, summary: 0, history: 0 } });
      return json({});
    });

    const user = userEvent.setup();
    renderWithClient(<App />);
    await screen.findByRole("heading", { name: "What shall we write?" });

    await user.type(box(), "hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(stream).toBeDefined());

    let hidden = true;
    const hiddenSpy = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    try {
      const done = {
        id: "c1",
        title: "Hidden reply",
        updated: new Date().toISOString(),
        messages: [
          { role: "user", content: "hello", sources: [], images: [] },
          { role: "assistant", content: "All done!", images: [], videos: [] },
        ],
        usage: null,
        context: { used: 50, window: 8192, source: "estimate", parts: { system: 25, bible: 0, lore: 0, summary: 0, history: 25 } },
      };
      chats[0] = done;
      stream!.enqueue(new TextEncoder().encode(`event: done\ndata: ${JSON.stringify(done)}\n\n`));
      stream!.close();

      await waitFor(() => expect(document.title).toBe("(1) Local · Lumio"));

      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(document.title).toBe("Local · Lumio"));
    } finally {
      hiddenSpy.mockRestore();
    }
  });
});
