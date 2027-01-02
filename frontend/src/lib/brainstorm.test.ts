import { describe, expect, it } from "vitest";
import type { Brainstorm, Chat } from "../types";
import { answerSaved, cardView, picksAfterReply, savedLine } from "./brainstorm";

const storm: Brainstorm = { id: "s", idea: "", edit_of: null, edit_sources: [], steps: [], offer_id: "old", description_due: true };
const idle = { current: -1, writing: false, finishing: false, making: false, result: null };

describe("picksAfterReply", () => {
  const made = { ...storm, description_due: false };
  const chat = (storms: (Brainstorm | null)[], extra: object = {}) =>
    ({ messages: storms.map((brainstorm) => ({ brainstorm, ...extra })) }) as unknown as Chat;
  const open = { ...made, offer_id: null };

  it("returns picks to the composer when the newest reply starts questions", () => {
    expect(picksAfterReply(chat([null, open]))).toBe("composer");
    expect(picksAfterReply(chat([open, open]))).toBe("composer");
  });

  it("gives them to the newest card while it waits for its picture", () => {
    expect(picksAfterReply(chat([open, null]))).toBe("card");
    expect(picksAfterReply(chat([storm, null]))).toBe("card");
    expect(picksAfterReply(chat([made, null], { proposed_images: [{ id: "old" }] }))).toBe("card");
    expect(picksAfterReply(chat([made, null], { failed_images: [{ id: "old" }] }))).toBe("card");
  });

  it("drops them when the newest card is done, also when an older one still waits", () => {
    expect(picksAfterReply(chat([made, null]))).toBe("nowhere");
    expect(picksAfterReply(chat([open, made, null]))).toBe("nowhere");
    expect(picksAfterReply(chat([null]))).toBe("nowhere");
    expect(picksAfterReply(chat([]))).toBe("nowhere");
  });
});

describe("cardView", () => {
  it("reads a due description before the old offer id", () => {
    expect(cardView({ ...idle, storm })).toBe("description-failed");
    expect(cardView({ ...idle, storm: { ...storm, description_due: false } })).toBe("dismissed");
    expect(cardView({ ...idle, storm: { ...storm, description_due: false, offer_id: null } })).toBe("question-failed");
  });
});

describe("answerSaved", () => {
  it("counts an answer as saved only when the chat shows it", () => {
    expect(answerSaved([], undefined, ["a"])).toBe(false);
    expect(answerSaved([], [], ["a"])).toBe(false);
    expect(answerSaved([], ["a"], ["a "])).toBe(true);
    expect(answerSaved(["a"], ["a"], ["b"])).toBe(false);
    expect(answerSaved(["a"], ["b"], ["b"])).toBe(true);
  });
});

describe("savedLine", () => {
  it.each([[0, ""], [1, "Your 1 answer is saved."], [3, "Your 3 answers are saved."]])("words %i", (count, line) => {
    expect(savedLine(count)).toBe(line);
  });
});
