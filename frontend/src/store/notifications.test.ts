// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat } from "../types";
import { readyLabelFor, useNotifications } from "./notifications";

const get = () => useNotifications.getState();

function stubAudio() {
  const start = vi.fn();
  const stop = vi.fn();
  const ctor = vi.fn(() => ({
    state: "running",
    currentTime: 0,
    destination: {},
    resume: vi.fn(),
    createOscillator: () => ({
      type: "sine",
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start,
      stop,
    }),
    createGain: () => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    }),
  }));
  vi.stubGlobal("AudioContext", ctor);
  return { ctor, start, stop };
}

describe("notifications store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    get().clear();
  });
  afterEach(() => {
    get().clear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("skips notifying when the user is already viewing that chat in the foreground", () => {
    const audio = stubAudio();
    get().setActiveChat("c1");
    get().notifyReady("c1", "Dragon story", "Image ready");
    expect(get().items).toEqual([]);
    expect(get().unread).toEqual({});
    expect(audio.start).not.toHaveBeenCalled();
  });

  it("plays a soft chime, shows a toast, marks the chat unread, and auto-dismisses the toast", () => {
    const audio = stubAudio();
    get().setActiveChat("c2");
    get().notifyReady("c1", "Dragon story", "Image ready");

    expect(audio.start).toHaveBeenCalledTimes(2);
    expect(get().items).toHaveLength(1);
    expect(get().items[0]).toMatchObject({ chatId: "c1", title: "Dragon story", label: "Image ready" });
    expect(get().unread.c1).toBe(true);

    vi.advanceTimersByTime(5000);
    expect(get().items).toEqual([]);
    // The subtle sidebar dot stays until the user opens the chat.
    expect(get().unread.c1).toBe(true);

    get().setActiveChat("c1");
    expect(get().unread.c1).toBeUndefined();
  });

  it("clears both the toast and unread marker as soon as the user opens that chat", () => {
    get().setActiveChat("c2");
    get().notifyReady("c1", "Dragon story", "Reply ready");
    expect(get().items).toHaveLength(1);

    get().setActiveChat("c1");
    expect(get().items).toEqual([]);
    expect(get().unread.c1).toBeUndefined();
  });

  it("persists unread chat ids to user storage and prunes deleted chats", () => {
    get().setActiveChat("c2");
    get().notifyReady("c1", "Dragon story", "Reply ready");
    get().notifyReady("c3", "Deleted chat", "Reply ready");
    expect(JSON.parse(localStorage.getItem("lumio:user:unread") ?? "[]")).toEqual(["c1", "c3"]);

    get().pruneUnread(["c1", "c2"]);
    expect(get().unread).toEqual({ c1: true });
    expect(JSON.parse(localStorage.getItem("lumio:user:unread") ?? "[]")).toEqual(["c1"]);

    get().setActiveChat("c1");
    expect(localStorage.getItem("lumio:user:unread")).toBeNull();
  });

  it("labels finished chats by media type", () => {
    const base = { id: "c1", title: "t", created: "", updated: "", bible: "", lore: "", summary: "", summary_upto: 0, messages: [] } as unknown as Chat;
    expect(readyLabelFor({ ...base, messages: [{ role: "assistant", content: "ok", images: [], videos: [] }] } as unknown as Chat)).toBe("Reply ready");
    expect(readyLabelFor({ ...base, messages: [{ role: "assistant", content: "ok", images: [{ id: "i1", media_type: "image/png" }], videos: [] }] } as unknown as Chat)).toBe("Image ready");
    expect(readyLabelFor({ ...base, messages: [{ role: "assistant", content: "ok", images: [], videos: [{ id: "v1" }] }] } as unknown as Chat)).toBe("Video ready");
  });

  it("keeps the active chat marked unread when a reply arrives while the tab is hidden until it becomes visible", () => {
    let hidden = true;
    const spy = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    try {
      get().setActiveChat("c1");
      get().notifyReady("c1", "Dragon story", "Image ready");

      expect(get().items).toHaveLength(1);
      expect(get().unread).toEqual({ c1: true });

      // Even after the toast expires and even if setActiveChat runs while still hidden, unread persists.
      vi.advanceTimersByTime(5000);
      get().setActiveChat("c1");
      expect(get().unread).toEqual({ c1: true });

      // Returning to the tab clears the active chat while keeping other background chats unread.
      get().notifyReady("c2", "Castle story", "Reply ready");
      expect(get().unread).toEqual({ c1: true, c2: true });

      hidden = false;
      get().markActiveRead();
      expect(get().unread).toEqual({ c2: true });
    } finally {
      spy.mockRestore();
    }
  });
});
