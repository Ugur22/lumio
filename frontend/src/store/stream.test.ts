import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAFT_KEY, isActiveStream, useStream } from "./stream";

const get = () => useStream.getState();
const entry = (key = "c1") => get().streams[key];

describe("stream store", () => {
  beforeEach(() => get().clearAll());

  it("starts as thinking for the given chat", () => {
    get().start("c1", "c1", "hi");
    expect(entry("c1")?.pending).toEqual({ text: "hi", chatId: "c1", images: [], illustrate: true, status: "thinking" });
  });

  it("records whether the turn was sent with Illustrate on", () => {
    get().start("c1", "c1", "hi", [], false);
    expect(entry("c1")?.pending?.illustrate).toBe(false);
    get().setReply("c1", "Hel");
    expect(entry("c1")?.pending?.illustrate).toBe(false);
    get().fail("c1", "boom");
    expect(entry("c1")?.pending?.illustrate).toBe(false);
  });

  it("keeps the thumbnails through the turn and revokes them when it is cleared", () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    get().start("c1", "c1", "hi", ["blob:a", "blob:b"]);
    get().setReply("c1", "Hel");
    expect(entry("c1")?.pending?.images).toEqual(["blob:a", "blob:b"]);
    get().clear("c1");
    expect(revoke).toHaveBeenCalledWith("blob:a");
    expect(revoke).toHaveBeenCalledWith("blob:b");
    revoke.mockRestore();
  });

  it("replaces the reply as it streams in", () => {
    get().start(DRAFT_KEY, null, "hi");
    get().setReply(DRAFT_KEY, "Hel");
    get().setReply(DRAFT_KEY, "Hello");
    expect(entry(DRAFT_KEY)?.pending).toEqual({ text: "hi", chatId: null, images: [], illustrate: true, status: "streaming", reply: "Hello" });
  });

  it("keeps the question and chat when the stream fails, and drops the partial reply", () => {
    get().start("c1", "c1", "hi");
    get().setReply("c1", "Hel");
    get().fail("c1", "boom");
    expect(entry("c1")?.pending).toEqual({ text: "hi", chatId: "c1", images: [], illustrate: true, status: "error", error: "boom" });
  });

  it("stays failed when a late reply frame arrives", () => {
    get().start("c1", "c1", "hi");
    get().fail("c1", "boom");
    get().setReply("c1", "late");
    expect(entry("c1")?.pending?.status).toBe("error");
  });

  it("holds the sources read for the turn, and forgets them on the next turn", () => {
    get().start("c1", "c1", "hi");
    get().setSources("c1", [{ url: "https://a.com", title: "A" }], ["Could not read https://b.com"]);
    expect(entry("c1")?.sources).toEqual([{ url: "https://a.com", title: "A" }]);
    expect(entry("c1")?.notes).toEqual(["Could not read https://b.com"]);

    get().clear("c1");
    get().start("c1", "c1", "again");
    expect(entry("c1")?.sources).toEqual([]);
  });

  it("holds the search query for the turn, and forgets it on the next turn", () => {
    get().start("c1", "c1", "hi");
    get().setSources("c1", [], [], "rust release");
    expect(entry("c1")?.query).toBe("rust release");
    get().clear("c1");
    expect(entry("c1")).toBeUndefined();
  });

  it("ignores sources that arrive after the turn was cleared", () => {
    get().start("c1", "c1", "hi");
    get().clear("c1");
    get().setSources("c1", [{ url: "https://a.com", title: "A" }], []);
    expect(entry("c1")).toBeUndefined();
  });

  it("ignores late updates once cleared", () => {
    get().start("c1", "c1", "hi");
    get().clear("c1");
    get().setReply("c1", "late");
    get().fail("c1", "late");
    expect(entry("c1")).toBeUndefined();
  });

  it("tracks independent streams per chat and re-keys a draft once bound to a real chat id", () => {
    get().start("draft:0", null, "draw a dragon");
    get().start("c2", "c2", "draw a castle");
    get().setReply("c2", "Castle");
    get().bind("draft:0", "c1", "c1");
    get().setReply("c1", "Dragon");

    expect(entry("draft:0")).toBeUndefined();
    expect(entry("c1")?.pending).toMatchObject({ chatId: "c1", status: "streaming", reply: "Dragon" });
    expect(entry("c2")?.pending).toMatchObject({ chatId: "c2", status: "streaming", reply: "Castle" });
    expect(isActiveStream(entry("c1"))).toBe(true);
    expect(isActiveStream(entry("c2"))).toBe(true);

    get().clear("c1");
    expect(entry("c1")).toBeUndefined();
    expect(entry("c2")?.pending).toMatchObject({ status: "streaming", reply: "Castle" });
  });
});

describe("illustration failures", () => {
  const fail = { prompt: "a harbour", status: 400, detail: "blocked" };
  beforeEach(() => get().clearAll());

  it("collects failures for the turn in flight and ignores them without one", () => {
    get().addFailure("c1", fail);
    expect(entry("c1")).toBeUndefined();
    get().start("c1", "c1", "hi");
    get().addFailure("c1", fail);
    expect(entry("c1")?.failures).toEqual([fail]);
  });

  it("survives clear after done, tied to the saved chat", () => {
    get().start("draft:0", null, "hi");
    get().addFailure("draft:0", fail);
    get().bind("draft:0", "new-chat", "new-chat");
    get().clear("new-chat");
    expect(entry("new-chat")?.failures).toEqual([fail]);
    expect(entry("new-chat")?.pending).toBeNull();
  });

  it("is cleared by the next send and by a chat change", () => {
    get().start("c1", "c1", "hi");
    get().addFailure("c1", fail);
    get().clear("c1");
    get().start("c1", "c1", "again");
    expect(entry("c1")?.failures).toEqual([]);
    get().addFailure("c1", fail);
    get().clear("c1");
    get().clearSettled("c1");
    expect(entry("c1")).toBeUndefined();
  });
});

describe("reasoning", () => {
  beforeEach(() => get().clearAll());

  it("accumulates while the turn is in flight and starts empty on each send", () => {
    get().start("c1", "c1", "hi");
    get().addReasoning("c1", "The user ");
    get().addReasoning("c1", "wants a scene.");
    expect(entry("c1")?.reasoning).toBe("The user wants a scene.");
    get().start("c1", "c1", "again");
    expect(entry("c1")?.reasoning).toBe("");
    expect(entry("c1")?.textAt).toBeNull();
  });

  it("ignores reasoning without a turn in flight or after a failure", () => {
    get().addReasoning("c1", "late");
    expect(entry("c1")).toBeUndefined();
    get().start("c1", "c1", "hi");
    get().fail("c1", "boom");
    get().addReasoning("c1", "late");
    expect(entry("c1")?.reasoning).toBe("");
  });

  it("times the first text once, from the start of the send", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    get().start("c1", "c1", "hi");
    expect(entry("c1")?.startedAt).toBe(1000);
    vi.setSystemTime(4000);
    get().setReply("c1", "");
    expect(entry("c1")?.textAt).toBeNull();
    get().setReply("c1", "H");
    vi.setSystemTime(9000);
    get().setReply("c1", "Hello");
    expect(entry("c1")?.textAt).toBe(4000);
    vi.useRealTimers();
  });

  it("outlives clear for the saved turn and goes on a chat change", () => {
    get().start("draft:0", null, "hi");
    get().addReasoning("draft:0", "thinking");
    get().setReply("draft:0", "Hi");
    get().bind("draft:0", "new-chat", "new-chat");
    get().clear("new-chat");
    expect(entry("new-chat")?.reasoning).toBe("thinking");
    expect(entry("new-chat")?.pending).toBeNull();
    get().clearSettled("new-chat");
    expect(entry("new-chat")).toBeUndefined();
  });

  it("is kept when the chat changes while the turn is still in flight", () => {
    get().start("c1", "c1", "hi");
    get().addReasoning("c1", "thinking");
    get().clearSettled("c1");
    expect(entry("c1")?.reasoning).toBe("thinking");
  });
});
