// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProposals } from "../store/proposals";
import { answered, button, card, deferred, extras, id, moment, offer, picture, posts, reset, show, stage, chatWith } from "../test/brainstorm";
import { json, renderWithClient } from "../test/helpers";
import { ReplyBody } from "./ReplyBody";

beforeEach(reset);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const due = { storm: { steps: [answered], description_due: true } };
const offered = { storm: { steps: [answered], offer_id: offer.id }, offers: [offer] };
const made = { storm: { steps: [answered], offer_id: offer.id }, images: [{ ...picture("d"), id: offer.id, prompt: offer.prompt }] };
const follow = { seq: 1, id, stepwise: true };
const fail = (detail: string) => () => json({ detail }, 502);

it("puts the pick in a row and loads only the area below", async () => {
  const next = deferred();
  show({ storm: { steps: [moment] } }, next.reply);
  await userEvent.click(button(/^A storm is arriving/));
  expect(screen.queryByRole("heading", { name: moment.question })).toBeNull();
  expect(button("Change Moment: A storm is arriving")).toBeTruthy();
  expect(screen.getByText("Writing the next question")).toBeTruthy();
  expect(screen.getByText('Building on "A storm is arriving"')).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe('Writing the next question. Building on "A storm is arriving"');
  await act(async () => next.resolve(json(chatWith({ storm: { steps: [{ ...moment, answers: ["A storm is arriving"] }, extras] } }))));
  expect(await screen.findByRole("heading", { name: extras.question })).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("");
});

it("says when it takes long, without announcing the seconds", () => {
  vi.useFakeTimers();
  show({ storm: { steps: [moment] } }, () => new Promise<Response>(() => undefined));
  fireEvent.click(button(/^A storm is arriving/));
  act(() => { vi.advanceTimersByTime(9000); });
  expect(screen.getByText("9 s").getAttribute("aria-hidden")).toBe("true");
  expect(screen.getByRole("status").textContent).toBe("Writing the next question. Taking longer than usual. Your answers are saved.");
});

it("moves to Description before asking for the text in a second call", async () => {
  const write = deferred();
  const { fetch } = show({ storm: { steps: [answered, extras] } }, { storm: { steps: [answered], description_due: true } }, write.reply);
  await userEvent.click(button("Describe it now"));
  await waitFor(() => expect(posts(fetch)).toHaveLength(2));
  expect(posts(fetch)[1]!.body).toEqual(follow);
  expect(stage()).toBe("Description");
  expect(screen.getByText("Writing the description")).toBeTruthy();
  expect(useProposals.getState().busy.c).toBe(true);
  await act(async () => write.resolve(json(chatWith(offered))));
  expect(await screen.findByRole("heading", { name: "Here is your picture in words" })).toBeTruthy();
  expect(button("Make the picture · about $0.04")).toBeTruthy();
  expect(screen.getByLabelText("Picture description").getAttribute("maxlength")).toBe("5000");
  expect(useProposals.getState().busy.c).toBeUndefined();
});

it("says that the description did not arrive, with the saved answers", async () => {
  const { serve } = show({ storm: { steps: [answered, extras] } }, { storm: { steps: [answered], description_due: true } }, fail("The writer is busy."));
  serve(due);
  await userEvent.click(button("Describe it now"));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("The description did not arrive");
  expect(alert.textContent).toContain("The writer is busy.");
  expect(alert.textContent).toContain("Your 1 answer is saved.");
  expect(screen.queryByRole("button", { name: "Describe it now" })).toBeNull();
});

it("tries the next question again from where it stopped", async () => {
  const again = deferred();
  const two = { storm: { steps: [answered, { ...extras, answers: ["Gulls"] }] } };
  const { fetch } = show(two, fail("Groq gave no usable question."), again.reply);
  expect(screen.getByRole("alert").textContent).not.toContain("Groq");
  expect(button("Describe it now")).toBeTruthy();
  await userEvent.click(button("Try again"));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Groq gave no usable question."));
  expect(screen.getByRole("alert").textContent).toContain("The next question did not arrive");
  expect(screen.getByRole("alert").textContent).toContain("Your 2 answers are saved.");
  await userEvent.click(button("Try again"));
  expect(screen.getByText("Trying again")).toBeTruthy();
  expect(posts(fetch)[1]!.body).toEqual(follow);
});

it("shows Description while it is due, with the picture from earlier answers below the card", () => {
  const old = picture("e");
  show({ storm: { steps: [answered], offer_id: old.id, description_due: true }, images: [old] });
  expect(stage()).toBe("Description");
  expect(screen.getByRole("alert").textContent).toContain("The description did not arrive");
  expect(screen.queryByRole("heading", { name: "Your picture is ready" })).toBeNull();
  const shown = screen.getByAltText("Illustration 1");
  expect(card().contains(shown)).toBe(false);
});

it("describes again after Not now", async () => {
  const skipped = { storm: { steps: [answered], offer_id: id } };
  const next = { ...offer, id: "f".repeat(32), prompt: "A new text" };
  const { fetch } = show(offered, skipped, { storm: { ...skipped.storm, description_due: true } },
    { storm: { steps: [answered], offer_id: next.id }, offers: [next] });
  await userEvent.click(button("Not now"));
  await userEvent.click(await screen.findByRole("button", { name: "Describe it now" }));
  expect(await screen.findByDisplayValue("A new text")).toBeTruthy();
  expect(posts(fetch).filter((p) => p.url.endsWith("/brainstorm")).map((p) => p.body)).toEqual([{ ...follow, finish: true }, follow]);
  expect(button("Change Moment: midnight")).toBeTruthy();
});

it("makes the picture in the same card, with the answers folded", async () => {
  const work = deferred();
  show(offered, work.reply);
  await userEvent.click(button("Make the picture · about $0.04"));
  expect(stage()).toBe("Picture");
  expect(screen.getByText("Making your picture")).toBeTruthy();
  expect(screen.getByTestId("picture-frame").style.aspectRatio).toBe("1792 / 1024");
  await act(async () => work.resolve(json(chatWith(made))));
  expect(await screen.findByRole("heading", { name: "Your picture is ready" })).toBeTruthy();
  expect(screen.getAllByRole("img", { name: "Your picture" })).toHaveLength(1);
  const download = screen.getByRole("link", { name: "Download" });
  expect(download.getAttribute("href")).toBe(`/api/chats/c/images/${offer.id}`);
  expect(download.hasAttribute("download")).toBe(true);
  expect(screen.queryByRole("button", { name: "Change Moment: midnight" })).toBeNull();
  await userEvent.click(button("Change your answers"));
  expect(document.activeElement).toBe(button("Change Moment: midnight"));
  expect(button("Change Moment: midnight")).toBeTruthy();
});

it("offers a new price card for a change to the finished picture", async () => {
  const redo = { ...offer, id: "f".repeat(32) };
  const { fetch } = show(made, { ...made, offers: [redo] });
  await userEvent.click(await screen.findByRole("button", { name: "Change something" }));
  expect(await screen.findByRole("button", { name: "Generate · about $0.04" })).toBeTruthy();
  expect(posts(fetch)[0]).toEqual({ url: "/api/chats/c/scene", body: { seq: 1, prompt: offer.prompt } });
});

it("goes back to the description when making fails, and does not pay again by itself", async () => {
  const { fetch } = show(offered, fail("The image model is down."));
  await userEvent.click(button("Make the picture · about $0.04"));
  expect((await screen.findByRole("alert")).textContent).toBe("The image model is down.");
  expect(stage()).toBe("Description");
  expect(button("Make the picture · about $0.04")).toBeTruthy();
  expect(posts(fetch)).toHaveLength(1);
});

it("shows a failed picture inside the card", () => {
  const failure = { id: offer.id, profile_id: "own", prompt: "p", detail: "Rejected by moderation.", status: 400, suggested_prompt: null,
    recommended_model: null, retryable: false, image_provider: "profile" as const, credits_refunded: null };
  show({ storm: offered.storm, failures: [failure] });
  expect(card().contains(screen.getByText(/Rejected by moderation/))).toBe(true);
});

it("copes with a picture that is no longer stored", () => {
  show(made);
  fireEvent.error(screen.getByRole("img", { name: "Your picture" }));
  expect(screen.getByText("Image no longer stored")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Download" })).toBeNull();
});

it("does not offer to describe again when a picture already stands under the card", () => {
  show({ storm: { steps: [answered], offer_id: "x" }, images: [picture("e")] });
  expect(screen.queryByRole("button", { name: "Describe it now" })).toBeNull();
  expect(screen.getByAltText("Illustration 1")).toBeTruthy();
});

it("words the description of a change as a change", () => {
  show({ storm: { ...offered.storm, edit_of: "a".repeat(32) }, offers: [{ ...offer, edit_of: "a".repeat(32) }], uploads: [picture("a")] });
  expect(screen.getByRole("heading", { name: "Here is your change in words" })).toBeTruthy();
  expect(button("Make the change · about $0.04")).toBeTruthy();
  expect(screen.getByAltText("The picture that will be changed")).toBeTruthy();
});

it("leaves the card's offer out of Generate all", () => {
  show({ storm: offered.storm, offers: [offer, { ...offer, id: "f".repeat(32) }] });
  expect(screen.queryByRole("button", { name: /Generate all/ })).toBeNull();
  expect(screen.getAllByRole("button", { name: /^Generate ·/ })).toHaveLength(1);
});

it("shows a question being written instead of a picture while the reply streams", () => {
  renderWithClient(<ReplyBody chatId="c" content="Let's see.\n\n[[image: brainstorm: a cat]]" streaming confirm />);
  expect(card()).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Writing the first question");
  expect(stage()).toBe("Questions");
  expect(screen.queryByRole("status", { name: "Preparing illustration" })).toBeNull();
});

it("still offers a description after Not now when an earlier picture stands under the card", () => {
  show({ storm: { steps: [answered], offer_id: id }, images: [picture("e")] });
  expect(stage()).toBe("Description");
  expect(button("Describe it now")).toBeTruthy();
});

it("sends the edited description, up to what the image model takes", async () => {
  const { fetch } = show({ ...offered, offers: [{ ...offer, max_chars: 1500 }] });
  const field = screen.getByLabelText("Picture description");
  expect(field.getAttribute("maxlength")).toBe("1500");
  await userEvent.type(field, ", in the rain");
  await userEvent.click(button("Make the picture · about $0.04"));
  await waitFor(() => expect(posts(fetch)[0]?.body).toEqual({ price: 0.04, prompt: `${offer.prompt}, in the rain` }));
});

it("holds the picked shape while the picture is made", async () => {
  const sizes = [{ size: "1792x1024", price: 0.04 }, { size: "1024x1536", price: 0.03 }];
  show({ ...offered, offers: [{ ...offer, sizes }] }, () => new Promise<Response>(() => undefined));
  await userEvent.click(screen.getByRole("radio", { name: "Portrait 2:3" }));
  await userEvent.click(button("Make the picture · about $0.03"));
  expect(screen.getByTestId("picture-frame").style.aspectRatio).toBe("1024 / 1536");
});
