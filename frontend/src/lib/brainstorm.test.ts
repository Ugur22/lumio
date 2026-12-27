import { describe, expect, it } from "vitest";
import type { Brainstorm } from "../types";
import { answerSaved, cardView, savedLine } from "./brainstorm";

const storm: Brainstorm = { id: "s", idea: "", edit_of: null, edit_sources: [], steps: [], offer_id: "old", description_due: true };
const idle = { current: -1, writing: false, finishing: false, making: false, result: null };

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
