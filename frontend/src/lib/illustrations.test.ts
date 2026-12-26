import { describe, expect, it } from "vitest";
import type { Brainstorm, ProposedImage } from "../types";
import { aspectOf, copyText, splitReply, type Illustration } from "./illustrations";

const ID = "0123456789abcdef0123456789abcdef";
const pic: Illustration = { id: ID, url: "/img/1", prompt: "a harbour at dusk" };

describe("splitReply", () => {
  it("waits for questions, not for a picture, when the reply starts a brainstorm", () => {
    const text = "Let's see.\n\n[[image: a barn]]\n\n[[image: Brainstorm: a cat]]\n\n[[image: brainstorm: a cat]]";
    expect(splitReply(text, [], true)).toEqual([{ kind: "text", text: "Let's see.\n\n" }, { kind: "asking" }]);
    expect(splitReply("[[image: a brainstorm: people at a table]]", [], true)).toEqual([{ kind: "pending" }]);
    expect(splitReply(text, [], true, false)).toEqual([{ kind: "text", text: "Let's see.\n\n" }]);
  });

  it("interleaves text and a known image", () => {
    const out = splitReply(`One.\n\n[[img:${ID}]]\n\nTwo.`, [pic], false);
    expect(out.map((s) => s.kind)).toEqual(["text", "image", "text"]);
  });

  it("ignores an id that is not in the message's images", () => {
    const out = splitReply(`One.\n[[img:${ID}]]\nTwo.`, [], false);
    expect(out.every((s) => s.kind === "text")).toBe(true);
    expect(JSON.stringify(out)).not.toContain("img:");
  });

  it("leaves ordinary brackets alone", () => {
    expect(splitReply("see [[note]] and [x]", [], true)).toEqual([{ kind: "text", text: "see [[note]] and [x]" }]);
  });

  it("shows a placeholder for a complete directive while streaming", () => {
    const out = splitReply("Intro.\n\n[[image: a lighthouse]]\n\nMore", [], true);
    expect(out.map((s) => s.kind)).toEqual(["text", "pending", "text"]);
  });

  it("drops directives silently while streaming with Illustrate off, keeping real pictures", () => {
    const out = splitReply(`Intro.\n\n[[image: a lighthouse]]\n\n[[img:${ID}]]\n\nMore`, [pic], true, false);
    expect(out.map((s) => s.kind)).toEqual(["text", "image", "text"]);
  });

  it.each(["[", "[[", "[[image:", "[[image: a light"])("hides the partial tail %j while streaming with Illustrate off", (tail) => {
    expect(splitReply(`Intro.${tail}`, [], true, false)).toEqual([{ kind: "text", text: "Intro." }]);
  });

  it("drops a stale directive once streaming is over", () => {
    const out = splitReply("Intro.\n[[image: a lighthouse]]\nMore", [], false);
    expect(out.map((s) => s.kind)).toEqual(["text", "text"]);
  });

  it.each(["[", "[[", "[[ima", "[[image:", "[[image: a light", "[[img:0123"])("hides the partial tail %j while streaming", (tail) => {
    expect(splitReply(`Intro.${tail}`, [], true)).toEqual([{ kind: "text", text: "Intro." }]);
  });

  it("keeps a partial tail visible when not streaming", () => {
    expect(splitReply("Intro.[[ima", [], false)).toEqual([{ kind: "text", text: "Intro.[[ima" }]);
  });
});

describe("splitReply with a question card", () => {
  const card = "c".repeat(32);
  const text = `[[img:${card}]]\n\n[[img:${ID}]]`;
  const storm: Brainstorm = { id: card, idea: "a cat", edit_of: null, edit_sources: [], steps: [], offer_id: ID, description_due: false };
  const offer = { id: ID } as ProposedImage;

  it("hands what the answers led to to the card only", () => {
    expect(splitReply(text, [pic], false, true, [], [], storm)).toEqual([
      { kind: "brainstorm", storm, result: { kind: "image", illustration: pic }, pictureAfter: false }]);
    expect(splitReply(text, [], false, true, [], [offer], storm)).toEqual([
      { kind: "brainstorm", storm, result: { kind: "proposed", offer }, pictureAfter: false }]);
  });

  it.each([{ description_due: true }, { offer_id: "other" }])("leaves a picture below the card (%o)", (change) => {
    const out = splitReply(text, [pic], false, true, [], [], { ...storm, ...change });
    expect(out.map((s) => s.kind)).toEqual(["brainstorm", "image"]);
    expect(out[0]).toMatchObject({ result: null, pictureAfter: true });
  });
});

describe("aspectOf", () => {
  it.each([["1792x1024", "1792 / 1024"], ["1024 × 1536", "1024 / 1536"], ["2K", "1 / 1"], ["0x0", "1 / 1"]])("reads %s", (size, ratio) => {
    expect(aspectOf(size)).toBe(ratio);
  });
});

describe("copyText", () => {
  it("removes markers and directives", () => {
    expect(copyText(`One.\n\n[[img:${ID}]]\n\nTwo.`)).toBe("One.\n\nTwo.");
  });
});
