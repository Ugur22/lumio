// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answered, button, chatWith, extras, id, moment, offer, picture, posts, reset, show } from "../test/brainstorm";
import { json } from "../test/helpers";

beforeEach(reset);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const body = (extra: object) => ({ seq: 1, id, ...extra, stepwise: true });
const first = async (fetch: ReturnType<typeof show>["fetch"]) => {
  await waitFor(() => expect(posts(fetch)[0]).toBeTruthy());
  return posts(fetch)[0]!.body;
};
const own = () => screen.getByLabelText("Your own answer");

it("sends one choice as the answer", async () => {
  const { fetch } = show({ storm: { steps: [moment] } });
  expect(screen.getByRole("heading", { name: moment.question })).toBeTruthy();
  expect(screen.getByText("Pick one to continue")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Describe it now" })).toBeNull();
  await userEvent.click(button(/^A storm is arriving/));
  expect(await first(fetch)).toEqual(body({ step: 0, answers: ["A storm is arriving"] }));
});

it("sends the user's own words with Enter, and offers a button only once there is text", async () => {
  const { fetch } = show({ storm: { steps: [moment] } });
  expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
  await userEvent.type(own(), "midnight");
  expect(button("Use this")).toBeTruthy();
  await userEvent.type(own(), "{Enter}");
  expect(await first(fetch)).toEqual(body({ step: 0, answers: ["midnight"] }));
});

it("collects several choices, own ones and text still in the box", async () => {
  const { fetch } = show({ storm: { steps: [extras] } });
  expect(screen.getByText("Pick as many as you like")).toBeTruthy();
  expect(button("Nothing else")).toBeTruthy();
  await userEvent.click(button(/^Gulls/));
  await userEvent.type(own(), "a kite");
  await userEvent.click(button("Add"));
  expect(button(/^a kite/).getAttribute("aria-pressed")).toBe("true");
  await userEvent.type(own(), "a dog");
  await userEvent.click(button("Next"));
  expect(await first(fetch)).toMatchObject({ answers: ["Gulls", "a kite", "a dog"] });
});

it("picks for the user", async () => {
  const { fetch } = show({ storm: { steps: [moment] } });
  await userEvent.click(button("Choose for me"));
  const { answers } = (await first(fetch)) as { answers: string[] };
  expect(moment.options.map((o) => o.label)).toContain(answers[0]);
});

it("stops early on request", async () => {
  const { fetch } = show({ storm: { steps: [answered, extras] } });
  await userEvent.click(button("Describe it now"));
  expect(await first(fetch)).toEqual(body({ finish: true }));
});

it("keeps what is picked when stopping early", async () => {
  const { fetch } = show({ storm: { steps: [answered, extras] } });
  await userEvent.click(button(/^Gulls/));
  await userEvent.type(own(), "a dog");
  await userEvent.click(button("Describe it now"));
  expect(await first(fetch)).toEqual(body({ step: 1, answers: ["Gulls", "a dog"], finish: true }));
});

it("opens an earlier answer to change it, also after the offer is made", async () => {
  const { fetch } = show({ storm: { steps: [{ ...moment, answers: ["The morning after"] }], offer_id: offer.id }, offers: [offer] });
  await userEvent.click(button("Change Moment: The morning after"));
  expect(button(/^The morning after/).getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(button(/^A storm is arriving/));
  expect(await first(fetch)).toMatchObject({ step: 0, answers: ["A storm is arriving"] });
});

it.each(["Keep my answer", /^midnight/])("closes a reopened answer without sending it (%s)", async (name) => {
  const { fetch } = show({ storm: { steps: [answered], offer_id: offer.id }, offers: [offer] });
  await userEvent.click(button("Change Moment: midnight"));
  await userEvent.click(button(name));
  expect(screen.queryByRole("heading", { name: moment.question })).toBeNull();
  expect(button("Change Moment: midnight")).toBeTruthy();
  expect(posts(fetch)).toEqual([]);
});

it("moves the focus to the question it opens, but not on load", async () => {
  show({ storm: { steps: [answered, extras] } });
  expect(document.activeElement).toBe(document.body);
  await userEvent.click(button("Change Moment: midnight"));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: moment.question }));
});

it("reopens the question with the pick when saving it failed", async () => {
  show({ storm: { steps: [extras] } }, () => json({ detail: "Another change is running." }, 409));
  await userEvent.click(button(/^Gulls/));
  await userEvent.click(button("Next"));
  expect((await screen.findByRole("alert")).textContent).toContain("Another change is running.");
  expect(button(/^Gulls/).getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByText(/saved/)).toBeNull();
});

it("keeps a changed answer open when the change was not saved", async () => {
  const { fetch } = show({ storm: { steps: [answered], offer_id: offer.id }, offers: [offer] }, () => json({ detail: "No." }, 500));
  await userEvent.click(button("Change Moment: midnight"));
  await userEvent.click(button(/^A storm is arriving/));
  expect((await screen.findByRole("alert")).textContent).toBe("No.");
  expect(button(/^A storm is arriving/).getAttribute("aria-pressed")).toBe("true");
  expect(button("Keep my answer")).toBeTruthy();
  await userEvent.click(button(/^A storm is arriving/));
  await waitFor(() => expect(posts(fetch).length).toBeGreaterThan(1));
  expect(posts(fetch)[1]!.body).toEqual(body({ step: 0, answers: ["A storm is arriving"] }));
});

it("shows which picture is being improved", () => {
  const source = "a".repeat(32);
  show({ storm: { steps: [moment], edit_of: source }, uploads: [{ ...picture("a"), id: source }] });
  expect(screen.getByAltText("The picture that will be changed").getAttribute("src")).toBe(`/api/chats/c/images/${source}`);
  // jsdom has no layout; without this class the card's flex column stretches the picture out of shape.
  expect(screen.getByAltText("The picture that will be changed").classList.contains("self-start")).toBe(true);
});

it("gives up the kept height when the card gets another width", async () => {
  let width = 400;
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
  show({ storm: { steps: [moment] } }, () => json(chatWith({ storm: { steps: [{ ...moment, answers: ["x"] }, extras] } })));
  await userEvent.click(button(/^A storm is arriving/));
  const box = () => screen.getByRole("heading", { name: extras.question }).parentElement!.parentElement as HTMLElement;
  await screen.findByRole("heading", { name: extras.question });
  fireEvent(window, new Event("resize"));
  expect(box().style.minHeight).toBe("500px");
  width = 700;
  fireEvent(window, new Event("resize"));
  expect(box().style.minHeight).toBe("");
});
