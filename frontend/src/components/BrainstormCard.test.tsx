// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, renderWithClient } from "../test/helpers";
import type { Brainstorm } from "../types";
import { Turn } from "./Turn";

beforeEach(() => useProposals.setState({ working: {}, errors: {}, edits: {}, busy: {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const id = "b".repeat(32);
const PATH = "/api/chats/c/brainstorm";
const moment = { topic: "Moment", question: "What moment are we in?", multi: false, answers: [], options: [
  { label: "A storm is arriving", hint: "Dark sky" }, { label: "The morning after", hint: "Calm water" }] };
const extras = { topic: "Also there", question: "What else belongs in it?", multi: true, answers: [], options: [
  { label: "Gulls", hint: "Movement" }, { label: "A ship", hint: "" }] };

function show(storm: Partial<Brainstorm>, answer = () => json({ id: "c", profile_id: null })) {
  const fetch = mockFetch((url) => {
    if (url === "/api/profiles") return json({ active: null, profiles: [] });
    return url === PATH ? answer() : json({ id: "c", profile_id: null });
  });
  renderWithClient(<Turn question="q" reply={{ kind: "text", content: `Let's see.\n\n[[img:${id}]]`, chatId: "c", seq: 1,
    brainstorm: { id, idea: "a keeper", steps: [], offer_id: null, description_due: false, ...storm } }} />);
  return fetch;
}
const button = (name: string) => screen.getByRole("button", { name });
const option = (name: RegExp) => screen.getByRole("button", { name });

it("sends one choice as the answer", async () => {
  const fetch = show({ steps: [moment] });
  expect(screen.getByRole("heading", { name: "What moment are we in?" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /That’s enough/ })).toBeNull();
  await userEvent.click(option(/^A storm is arriving/));
  await waitFor(() => expect(bodyOf(fetch, PATH)).toEqual({ seq: 1, id, step: 0, answers: ["A storm is arriving"] }));
});

it("sends the user's own words", async () => {
  const fetch = show({ steps: [moment] });
  expect((button("Use this") as HTMLButtonElement).disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("Your own answer"), "midnight{Enter}");
  await waitFor(() => expect(bodyOf(fetch, PATH)).toMatchObject({ step: 0, answers: ["midnight"] }));
});

it("collects several choices, own ones and text still in the box", async () => {
  const fetch = show({ steps: [extras] });
  expect(button("Nothing else")).toBeTruthy();
  await userEvent.click(option(/^Gulls/));
  await userEvent.type(screen.getByLabelText("Your own answer"), "a kite");
  await userEvent.click(button("Add"));
  expect(option(/^a kite/).getAttribute("aria-pressed")).toBe("true");
  await userEvent.type(screen.getByLabelText("Your own answer"), "a dog");
  await userEvent.click(button("Next"));
  await waitFor(() => expect(bodyOf(fetch, PATH)).toMatchObject({ answers: ["Gulls", "a kite", "a dog"] }));
});

it("picks for the user", async () => {
  const fetch = show({ steps: [moment] });
  await userEvent.click(button("You choose"));
  await waitFor(() => expect(bodyOf(fetch, PATH)).toBeTruthy());
  const [picked] = bodyOf(fetch, PATH)?.answers as string[];
  expect(moment.options.map((o) => o.label)).toContain(picked);
});

it("stops early on request", async () => {
  const fetch = show({ steps: [{ ...moment, answers: ["midnight"] }, extras] });
  await userEvent.click(button("That’s enough, describe it"));
  await waitFor(() => expect(bodyOf(fetch, PATH)).toEqual({ seq: 1, id, finish: true }));
});

it("opens an earlier answer to change it, also after the card is made", async () => {
  const fetch = show({ steps: [{ ...moment, answers: ["The morning after"] }], offer_id: "x" });
  expect(screen.queryByRole("heading")).toBeNull();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await userEvent.click(button("Change Moment: The morning after"));
  expect(option(/^The morning after/).getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(option(/^A storm is arriving/));
  await waitFor(() => expect(bodyOf(fetch, PATH)).toMatchObject({ step: 0, answers: ["A storm is arriving"] }));
});

it("shows why a step failed and tries it again", async () => {
  const fetch = show({ steps: [{ ...moment, answers: ["midnight"] }] }, () => json({ detail: "Groq gave no usable question." }, 502));
  await userEvent.click(button("Try again"));
  expect((await screen.findByRole("alert")).textContent).toContain("no usable question");
  expect(bodyOf(fetch, PATH)).toEqual({ seq: 1, id });
  expect(button("Try again")).toBeTruthy();
});

it("keeps what is picked when stopping early", async () => {
  const fetch = show({ steps: [{ ...moment, answers: ["midnight"] }, extras] });
  await userEvent.click(option(/^Gulls/));
  await userEvent.type(screen.getByLabelText("Your own answer"), "a dog");
  await userEvent.click(button("That’s enough, describe it"));
  await waitFor(() => expect(bodyOf(fetch, PATH)).toEqual({ seq: 1, id, step: 1, answers: ["Gulls", "a dog"], finish: true }));
});

it.each(["Keep my answer", /^midnight/])("closes a reopened answer without sending it (%s)", async (name) => {
  const fetch = show({ steps: [{ ...moment, answers: ["midnight"] }], offer_id: "x" });
  await userEvent.click(button("Change Moment: midnight"));
  expect(option(/^midnight/).getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(screen.getByRole("button", { name }));
  expect(screen.queryByRole("heading")).toBeNull();
  expect(button("Change Moment: midnight")).toBeTruthy();
  expect(bodyOf(fetch, PATH)).toBeUndefined();
});

it("offers another try when a changed answer was not described", () => {
  show({ steps: [{ ...moment, answers: ["midnight"] }], offer_id: "x", description_due: true });
  expect(button("Try again")).toBeTruthy();
});

it("moves the focus to the question it opens, but not on load", async () => {
  show({ steps: [{ ...moment, answers: ["midnight"] }, extras] });
  expect(document.activeElement).toBe(document.body);
  await userEvent.click(button("Change Moment: midnight"));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: moment.question }));
});
