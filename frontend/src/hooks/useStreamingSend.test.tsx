// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Turn } from "../components/Turn";
import type { TrialFailure } from "../lib/trial";
import { useCharacterPicks } from "../store/characterPicks";
import { DRAFT_KEY, useStream } from "../store/stream";
import { json, mockFetch } from "../test/helpers";
import { useStreamingSend } from "./useStreamingSend";
import { trialKey } from "./useTrial";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useStream.getState().clearAll();
  useCharacterPicks.getState().clearAll();
});

function setup(onTrialRefused?: (failure: TrialFailure) => void, blocked = false) {
  const client = new QueryClient();
  client.setQueryData(trialKey, { enrolled: true, limit: 5, used: 2, remaining: 3, ended: false });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(() => useStreamingSend({ onTrialRefused, blocked }), { wrapper });
  const send = (chatId = "c1") => act(() => hook.result.current.send(chatId, "hello", [], false, false, () => undefined));
  return { client, hook, send };
}

const pending = (key = "c1") => useStream.getState().streams[key]?.pending ?? null;
const entry = (key = "c1") => useStream.getState().streams[key];
const stale = (client: QueryClient) => client.getQueryState(trialKey)?.isInvalidated;

describe("useStreamingSend and the free trial", () => {
  it("shows the trial-ended message as a notice, opens Providers, and refreshes the count on a 402", async () => {
    mockFetch(() => json({ detail: "Your free trial has ended. Add your own provider to continue." }, 402));
    const refused = vi.fn();
    const { client, send } = setup(refused);
    send();
    await waitFor(() => expect(pending()?.status).toBe("error"));
    expect(pending()).toMatchObject({ error: "Your free trial has ended. Add your own provider to continue.", notice: true });
    expect(refused).toHaveBeenCalledWith({ kind: "ended", message: "Your free trial has ended. Add your own provider to continue." });
    await waitFor(() => expect(stale(client)).toBe(true));
  });

  it("shows the trials-are-full message on a 503 without treating it as a fault", async () => {
    mockFetch(() => json({ detail: "Free trials are full today, try tomorrow" }, 503, { "Retry-After": "3600" }));
    const refused = vi.fn();
    const { client, send } = setup(refused);
    send();
    await waitFor(() => expect(pending()?.status).toBe("error"));
    expect(pending()).toMatchObject({ error: "Free trials are full today, try tomorrow", notice: true });
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ kind: "full" }));
    expect(stale(client)).toBeFalsy();
  });

  it("keeps any other failure a plain error", async () => {
    mockFetch(() => json({ detail: "Upstream exploded" }, 500));
    const refused = vi.fn();
    const { send } = setup(refused);
    send();
    await waitFor(() => expect(pending()?.status).toBe("error"));
    expect(pending()).toMatchObject({ error: "Upstream exploded" });
    expect(pending()).not.toHaveProperty("notice");
    expect(refused).not.toHaveBeenCalled();
  });

  it("refreshes the count when a reply's done event carries trial", async () => {
    const done = { id: "c1", messages: [], title: "t", usage: null, context: {}, trial: { remaining: 2 } };
    mockFetch(
      () => new Response(`event: done\ndata: ${JSON.stringify(done)}\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
    const { client, send } = setup();
    send();
    await waitFor(() => expect(stale(client)).toBe(true));
  });

  it("leaves the count alone for a reply without trial", async () => {
    const done = { id: "c1", messages: [], title: "t", usage: null, context: {} };
    mockFetch(
      () => new Response(`event: done\ndata: ${JSON.stringify(done)}\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
    const { client, send } = setup();
    send();
    await waitFor(() => expect(pending()).toBeNull());
    expect(stale(client)).toBeFalsy();
  });
});

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const doneChat = { id: "c1", messages: [], title: "t", usage: null, context: {} };

describe("useStreamingSend reasoning and smoothing", () => {
  it("keeps the streamed reasoning for the saved turn, tied to its chat", async () => {
    const body = sse("reasoning", { text: "The user " }) + sse("reasoning", { text: "wants a scene." }) + sse("delta", { text: "Hi" }) + sse("done", doneChat);
    mockFetch(() => new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    const { send } = setup();
    send();
    await waitFor(() => expect(pending()).toBeNull());
    expect(entry("c1")).toMatchObject({ reasoning: "The user wants a scene." });
    expect(entry("c1")?.textAt).not.toBeNull();
  });

  it("starts the next send without the previous reasoning", async () => {
    const first = sse("reasoning", { text: "old thoughts" }) + sse("done", doneChat);
    mockFetch(() => new Response(first, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    const { send } = setup();
    send();
    await waitFor(() => expect(pending()).toBeNull());
    expect(entry("c1")?.reasoning).toBe("old thoughts");
    mockFetch(() => json({ detail: "nope" }, 500));
    send();
    expect(entry("c1")?.reasoning).toBe("");
  });

  it("shows the whole buffered reply when done arrives, without waiting for the beat", async () => {
    const reply = "The rain had been at Vlissen Quay for six days.";
    const body = sse("delta", { text: reply.slice(0, 20) }) + sse("delta", { text: reply.slice(20) }) + sse("done", doneChat);
    mockFetch(() => new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    const setReply = vi.spyOn(useStream.getState(), "setReply");
    const { send } = setup();
    send();
    await waitFor(() => expect(pending()).toBeNull());
    expect(setReply).toHaveBeenLastCalledWith("c1", reply);
    setReply.mockRestore();
  });

  it("shows the whole buffered reply when the user stops", async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const enc = new TextEncoder();
    mockFetch((url, init) => {
      if (String(url).endsWith("/cancel")) return new Response(null, { status: 204 });
      if (String(url) === "/api/chats/c1") return json(doneChat);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            stream = c;
            init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    });
    const setReply = vi.spyOn(useStream.getState(), "setReply");
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useStreamingSend(), { wrapper });
    act(() => hook.result.current.send("c1", "hello", [], false, false, () => undefined));
    await waitFor(() => expect(stream).toBeDefined());
    stream.enqueue(enc.encode(sse("delta", { text: "Half a " }) + sse("delta", { text: "sentence" })));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 10));
    act(() => hook.result.current.stop("c1"));
    expect(setReply).toHaveBeenLastCalledWith("c1", "Half a sentence");
    setReply.mockRestore();
  });

  it("shows a neutral notice, not a failure, when the user stops before any text", async () => {
    const calls: string[] = [];
    mockFetch((url, init) => {
      const path = `${init?.method ?? "GET"} ${String(url)}`;
      calls.push(path);
      if (String(url) === "/api/chats") return json({ id: "cnew", messages: [], title: "New" }, 201);
      if (String(url).endsWith("/cancel") || init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook = renderHook(() => useStreamingSend(), { wrapper });
    act(() => hook.result.current.send(null, "hello", [], false, false, () => undefined));
    await waitFor(() => expect(calls).toContain("POST /api/chats/cnew/messages"));
    act(() => hook.result.current.stop("cnew"));
    await waitFor(() => expect(pending(DRAFT_KEY)?.status).toBe("error"));
    expect(pending(DRAFT_KEY)).toMatchObject({ notice: true, error: expect.stringMatching(/^Stopped/) });
    expect(calls.indexOf("POST /api/chats/cnew/messages/cancel")).toBeGreaterThan(-1);
    expect(calls.indexOf("POST /api/chats/cnew/messages/cancel")).toBeLessThan(calls.indexOf("DELETE /api/chats/cnew"));
  });

  it("marks a 409 chat-busy error so the user can stop the running reply", async () => {
    const fetcher = mockFetch((url) =>
      String(url).endsWith("/cancel")
        ? new Response(null, { status: 204 })
        : json({ detail: "A reply is already being generated in this chat" }, 409),
    );
    const { client, send } = setup();
    send();
    await waitFor(() => expect(pending()?.status).toBe("error"));
    expect(pending()).toMatchObject({ error: "A reply is already being generated in this chat", busy: true });

    render(
      <QueryClientProvider client={client}>
        <Turn question="hello" reply={{ kind: "error", message: "A reply is already being generated in this chat", busy: true, chatId: "c1" }} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Stop running reply" }));
    await waitFor(() => expect(pending()).toBeNull());
    expect(fetcher).toHaveBeenCalledWith("/api/chats/c1/messages/cancel", expect.objectContaining({ method: "POST" }));
  });
});

describe("useStreamingSend concurrent chats", () => {
  it("streams two chats simultaneously and lets Stop cancel only one", async () => {
    const streams: Record<string, ReadableStreamDefaultController<Uint8Array>> = {};
    const enc = new TextEncoder();
    mockFetch((url, init) => {
      const m = /\/api\/chats\/(c\d+)\/messages$/.exec(String(url));
      if (String(url).endsWith("/cancel")) return new Response(null, { status: 204 });
      if (m) {
        const id = m[1]!;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              streams[id] = c;
              init?.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return json({ id: "c1", messages: [], title: "t" });
    });

    const saved = vi.fn();
    const { hook } = setup();
    act(() => {
      hook.result.current.send("c1", "first", [], false, false, saved);
      hook.result.current.send("c2", "second", [], false, false, saved);
    });
    await waitFor(() => expect(streams.c1 && streams.c2).toBeTruthy());

    // Stopping c1 leaves c2 running and able to finish cleanly.
    act(() => hook.result.current.stop("c1"));
    await waitFor(() => expect(pending("c1")?.status).toBe("error"));
    expect(pending("c2")?.status).toBe("thinking");

    const done2 = { id: "c2", messages: [{ role: "user", content: "second", sources: [], images: [] }, { role: "assistant", content: "Done 2", images: [] }], title: "second", usage: null, context: {} };
    streams.c2!.enqueue(enc.encode(sse("delta", { text: "Done 2" }) + sse("done", done2)));
    streams.c2!.close();

    await waitFor(() => expect(pending("c2")).toBeNull());
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: "c2" }));
  });
});

describe("useStreamingSend and the picked characters", () => {
  const DRAFT = "draft:1";
  const state = () => useCharacterPicks.getState();
  const pick = (key: string, id: string) => act(() => state().toggle(key, id));
  const plain = { role: "assistant", content: "Hi", brainstorm: null };
  const asks = (id = "s") => ({ role: "assistant", content: "", brainstorm: { id, steps: [], offer_id: null } });
  const done = (...messages: unknown[]) =>
    new Response(sse("done", { ...doneChat, messages }), { headers: { "Content-Type": "text/event-stream" } });

  // The reply waits until `finish` is called, so picks can change while it is on its way.
  function sending(chatId: string | null, characterIds = ["ada"]) {
    let finish: (r: Response) => void = () => undefined;
    const reply = new Promise<Response>((resolve) => { finish = resolve; });
    const fetch = mockFetch((url, init) => {
      if (url.endsWith("/messages")) return reply;
      return init?.method === "DELETE" ? new Response(null, { status: 204 }) : json(doneChat);
    });
    const { hook } = setup();
    act(() => hook.result.current.send(chatId, "draw her", [], false, true, () => undefined, undefined, false, false, { draftKey: DRAFT, characterIds }));
    return { fetch, finish: (r: Response) => act(async () => finish(r)) };
  }

  it("brings them back when the reply starts questions, with one picked meanwhile", async () => {
    pick("c1", "ada");
    const { finish } = sending("c1");
    expect(state().picks).toEqual({});
    pick("c1", "ben");
    await finish(done(asks()));
    await waitFor(() => expect(state().picks).toEqual({ c1: ["ada", "ben"] }));
  });

  it("drops them when the reply asks nothing and no card waits", async () => {
    pick("c1", "ada");
    const { finish } = sending("c1");
    await finish(done(plain));
    await waitFor(() => expect(state().sent).toEqual({}));
    expect(state()).toMatchObject({ picks: {}, kept: {} });
  });

  it("keeps them for the card when another message goes out during the questions, and not for later questions", async () => {
    pick("c1", "ada");
    await sending("c1").finish(done(asks(), plain));
    await waitFor(() => expect(state().kept).toEqual({ c1: ["ada"] }));
    expect(state().picks).toEqual({});
    await sending("c1", []).finish(done(asks(), plain, asks("s2")));
    await waitFor(() => expect(state().kept).toEqual({}));
    expect(state().picks).toEqual({});
  });

  it("moves them to a new chat's id", async () => {
    pick(DRAFT, "ada");
    const { fetch, finish } = sending(null);
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/c1/messages"))).toBe(true));
    expect(state().sent).toEqual({ c1: ["ada"] });
    await finish(done(asks()));
    await waitFor(() => expect(state().picks).toEqual({ c1: ["ada"] }));
  });

  it.each([["c1", "c1"], [null, DRAFT]])("gives them back after a failed send (chat %s)", async (chatId, key) => {
    pick(key, "ada");
    await sending(chatId).finish(json({ detail: "No." }, 500));
    await waitFor(() => expect(state().picks).toEqual({ [key]: ["ada"] }));
    expect(state().sent).toEqual({});
  });

  it("leaves them alone on a send that does not use them", async () => {
    pick("c1", "ada");
    const { finish } = sending("c1", []);
    expect(state().picks).toEqual({ c1: ["ada"] });
    await finish(done(plain));
    await waitFor(() => expect(pending()).toBeNull());
    expect(state().picks).toEqual({ c1: ["ada"] });
  });
});

describe("useStreamingSend with no provider", () => {
  it("drops a send without a request, a pending message or an error", () => {
    const fetcher = mockFetch(() => json({}));
    const { send } = setup(undefined, true);
    send();
    expect(fetcher).not.toHaveBeenCalled();
    expect(pending()).toBeNull();
  });
});
