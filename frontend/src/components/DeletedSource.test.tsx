// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatKey } from "../hooks/useChats";
import { SEEDANCE_FLASH_MODEL } from "../lib/videos";
import { answered, button, card, moment, offer, picture, posts, reset, show } from "../test/brainstorm";
import { json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Chat, ImageRef, ProposedImage, ProposedVideo } from "../types";
import { ReplyBody } from "./ReplyBody";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  reset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const kept = picture("1");
const gone = "2".repeat(32);
const change = (digit: string, ...sources: string[]): ProposedImage =>
  ({ ...offer, id: digit.repeat(32), edit_of: sources[0] ?? null, edit_sources: sources });
const clip = (source: string): ProposedVideo => ({
  id: "e".repeat(32), profile_id: "v", provider: null, prompt: "Waves", model: SEEDANCE_FLASH_MODEL, resolution: "720p", ratio: "16:9",
  duration: 5, audio: true, price: 0.45, source_image: source, source_images: [source], source_videos: [], note: null, reference_seconds: 0, max_chars: 5000,
});
const disabled = (name: RegExp) => (button(name) as HTMLButtonElement).disabled;

// A loaded chat that holds `images`; null stands for a chat that is not loaded.
function cards({ images = [], offers = [], videos = [] }: { images?: ImageRef[] | null; offers?: ProposedImage[]; videos?: ProposedVideo[] }) {
  const fetch = mockFetch(() => json({ id: "c" }));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  if (images) client.setQueryData(chatKey("c"), { id: "c", messages: [{ role: "user", content: "q", images }] } as unknown as Chat);
  const content = [...offers.map((o) => `[[img:${o.id}]]`), ...videos.map((v) => `[[vid:${v.id}]]`)].join("\n\n");
  renderWithClient(<ReplyBody chatId="c" seq={1} content={content} proposedImages={offers} proposedVideos={videos} />, client);
  return fetch;
}

it.each([
  ["picture", { offers: [change("a", gone)] }],
  ["video", { videos: [clip(gone)] }],
])("offers only Skip on a %s card whose source was deleted", (_, waiting) => {
  cards({ images: [kept], ...waiting });
  expect(screen.getByText("Picture deleted")).toBeTruthy();
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText(/A picture this needs was deleted/)).toBeTruthy();
  expect(disabled(/^Generate · /)).toBe(true);
  expect(disabled(/^Skip$/)).toBe(false);
});

it.each([
  ["the chat still holds it", [kept]],
  ["the chat is not loaded", null],
])("leaves the card alone when %s", (_, images) => {
  cards({ images, offers: [change("a", kept.id)] });
  expect(screen.getByRole("img").getAttribute("src")).toBe(`/api/chats/c/images/${kept.id}`);
  expect(screen.queryByText("Picture deleted")).toBeNull();
  expect(disabled(/^Generate · /)).toBe(false);
});

it("counts a picture made in a reply as still there", () => {
  show({ storm: { steps: [moment], edit_of: kept.id }, images: [kept] });
  expect(screen.getByAltText("The picture that will be changed")).toBeTruthy();
  expect(screen.queryByText(/deleted/)).toBeNull();
});

it("marks only the deleted one of several references", () => {
  cards({ images: [kept], offers: [change("a", kept.id, gone)] });
  expect(screen.getAllByRole("img")).toHaveLength(1);
  expect(screen.getByText("Picture deleted")).toBeTruthy();
  expect(disabled(/^Generate · /)).toBe(true);
});

it("leaves a card that cannot be made out of Generate all", async () => {
  const fetch = cards({ images: [kept], offers: [change("a", gone), change("b"), change("c", kept.id)] });
  await userEvent.click(button("Generate all 2 · about $0.08"));
  await waitFor(() => expect(posts(fetch).map((p) => p.url)).toEqual(["b", "c"].map((d) => `/api/chats/c/images/${d.repeat(32)}/generate`)));
  cleanup();
  cards({ images: [kept], offers: [change("a", gone), change("b")] });
  expect(screen.queryByRole("button", { name: /Generate all/ })).toBeNull();
});

it.each([
  ["an open question", { steps: [answered, moment] }],
  ["a question that did not arrive", { steps: [answered] }],
  ["a description that did not arrive", { steps: [answered], description_due: true }],
  ["a proposal that was put away", { steps: [answered], offer_id: "b".repeat(32) }],
])("ends a brainstorm about a deleted picture at %s", (_, storm) => {
  const { fetch } = show({ storm: { ...storm, edit_of: gone } });
  expect(card().textContent).toContain("The picture you wanted to change was deleted");
  expect(screen.getByText("Picture deleted")).toBeTruthy();
  expect(card().querySelectorAll("button")).toHaveLength(0);
  expect(posts(fetch)).toEqual([]);
});

it("lets a brainstormed change to a deleted picture only be put away", () => {
  show({ storm: { steps: [answered], offer_id: offer.id, edit_of: gone }, offers: [{ ...offer, edit_of: gone }] });
  expect(disabled(/^Make the change/)).toBe(true);
  expect(disabled(/^Not now$/)).toBe(false);
  expect(screen.queryByRole("button", { name: /^Change/ })).toBeNull();
});

it("keeps a finished change, without offering new answers the server would refuse", () => {
  show({ storm: { steps: [answered], offer_id: kept.id, edit_of: gone }, images: [kept] });
  expect(screen.getByRole("heading", { name: "Your picture is ready" })).toBeTruthy();
  expect(screen.getByRole("img", { name: "Your picture" })).toBeTruthy();
  expect(card().textContent).toContain("midnight");
  expect(screen.queryByText(/was deleted/)).toBeNull();
  expect(screen.queryByRole("button", { name: /^Change your answers/ })).toBeNull();
});
