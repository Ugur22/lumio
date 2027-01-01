import { describe, expect, it } from "vitest";
import type { ChatMediaItem } from "./chatMedia";
import { defaultAttachScope, pickNumbers, togglePick } from "./imagePicks";

const item = (id: string, key = id) => ({ id, key }) as ChatMediaItem;

describe("togglePick", () => {
  it("keeps the order of picking and renumbers after a removal", () => {
    let picks = togglePick([], item("b"), 6);
    picks = togglePick(picks, item("a"), 6);
    picks = togglePick(picks, item("c"), 6);
    picks = togglePick(picks, item("b"), 6);
    expect([...pickNumbers(picks)]).toEqual([["a", 1], ["c", 2]]);
  });

  it("treats one picture in two messages as the same pick", () => {
    expect(togglePick([item("a", "a:1")], item("a", "a:2"), 6)).toEqual([]);
  });

  it("stops at the limit but still lets a pick go", () => {
    const full = [item("a"), item("b")];
    expect(togglePick(full, item("c"), 2)).toBe(full);
    expect(togglePick(full, item("a"), 2)).toEqual([item("b")]);
  });
});

describe("defaultAttachScope", () => {
  it("prefers the open chat unless it has no pictures", () => {
    expect(defaultAttachScope(2, false)).toBe("chat");
    expect(defaultAttachScope(0, true)).toBe("chat");
    expect(defaultAttachScope(0, false)).toBe("all");
  });
});
