// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatKey } from "../hooks/useChats";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, renderWithClient, stubResizeObserver } from "../test/helpers";
import type { ProposedImage } from "../types";
import { ReplyBody } from "./ReplyBody";

beforeEach(() => {
  stubResizeObserver();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const offer = (digit: string, price: number | null = 0.02): ProposedImage => ({
  id: digit.repeat(32), profile_id: "p", image_provider: "modelark", prompt: `scene ${digit}`,
  model: "dola-seedream-5-5-261028", size: "1024x1024", price, suggested: false, reference_fee: null, edit_of: null, edit_sources: [],
  character_ids: [], character_names: [], character_ref_count: 0, scene: false, note: null, max_chars: 5000, sizes: [],
});
const generatePath = (o: ProposedImage) => `/api/chats/c/images/${o.id}/generate`;

function show(offers: ProposedImage[], handler: Parameters<typeof mockFetch>[0] = () => json({ id: "c" })) {
  const fetch = mockFetch(handler);
  const content = offers.map((o) => `[[img:${o.id}]]`).join("\n\nThen.\n\n");
  return { fetch, ...renderWithClient(<ReplyBody chatId="c" content={content} proposedImages={offers} />) };
}

it("shows the price and sends nothing until it is accepted", async () => {
  const one = offer("a");
  const { fetch, client } = show([one]);
  expect(screen.getByDisplayValue("scene a")).toBeTruthy();
  expect(screen.getByText("Seedream 5.5 · 1024x1024")).toBeTruthy();
  expect(screen.queryByText(/Generate all/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Generate · about $0.02" }));
  await waitFor(() => expect(client.getQueryData(chatKey("c"))).toEqual({ id: "c" }));
  expect(bodyOf(fetch, generatePath(one))).toEqual({ price: 0.02, prompt: "scene a" });
});

it("says so when the price is unknown, also in the total", () => {
  show([offer("a", null), offer("b")]);
  expect(screen.getByRole("button", { name: "Generate · price unavailable" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Generate all 2 · price unavailable" })).toBeTruthy();
});

it("shows progress and locks the other cards while one is made", async () => {
  let finish: (response: Response) => void = () => undefined;
  show([offer("a"), offer("b")], () => new Promise<Response>((resolve) => { finish = resolve; }));
  await userEvent.click(screen.getAllByRole("button", { name: "Generate · about $0.02" })[0]!);
  expect(await screen.findByRole("status", { name: "Illustrating" })).toBeTruthy();
  expect((screen.getByRole("button", { name: "Generate · about $0.02" }) as HTMLButtonElement).disabled).toBe(true);
  finish(json({ id: "c" }));
  await waitFor(() => expect(screen.queryByRole("status", { name: "Illustrating" })).toBeNull());
});

it("generates all in order for the summed price", async () => {
  const offers = [offer("a"), offer("b"), offer("d")];
  const { fetch } = show(offers);
  await userEvent.click(screen.getByRole("button", { name: "Generate all 3 · about $0.06" }));
  await waitFor(() => expect(fetch.mock.calls.map(([url]) => url)).toEqual(offers.map(generatePath)));
});

it("stops at the first failure and keeps the card with the reason", async () => {
  const { fetch } = show([offer("a"), offer("b")], () => json({ detail: "Illustration failed (429): usage limit" }, 502));
  await userEvent.click(screen.getByRole("button", { name: /Generate all/ }));
  expect((await screen.findByRole("alert")).textContent).toContain("(429)");
  await waitFor(() => expect((screen.getByRole("button", { name: /Generate all/ }) as HTMLButtonElement).disabled).toBe(false));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("skips a picture", async () => {
  const one = offer("a");
  const { fetch } = show([one]);
  await userEvent.click(screen.getByRole("button", { name: "Skip" }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(`/api/chats/c/images/${one.id}/proposal`, expect.objectContaining({ method: "DELETE" })));
});

it("does not generate all while one description is empty", async () => {
  show([offer("a"), offer("b")]);
  await userEvent.clear(screen.getByDisplayValue("scene a"));
  expect((screen.getByRole("button", { name: /Generate all/ }) as HTMLButtonElement).disabled).toBe(true);
});

const shapes = [
  { size: "2352x1008", price: 0.02 },
  { size: "1792x1024", price: 0.06 },
  { size: "1024x1024", price: 0.02 },
  { size: "1024x1792", price: 0.06 },
];

it("changes the price with the shape and sends both", async () => {
  const one = { ...offer("a"), sizes: shapes };
  const { fetch } = show([one, offer("b")]);
  expect(screen.getByRole("radio", { name: "Square 1:1" }).getAttribute("aria-checked")).toBe("true");
  await userEvent.click(screen.getByRole("radio", { name: "Cinema 21:9" }));
  expect(screen.getByText("Seedream 5.5 · 2352x1008")).toBeTruthy();
  expect(screen.getByText("Very wide, good for 3 frames or panoramas")).toBeTruthy();
  await userEvent.click(screen.getByRole("radio", { name: "Wide 16:9" }));
  expect(screen.getByText("Seedream 5.5 · 1792x1024")).toBeTruthy();
  expect(screen.getByText("Fills a computer or TV screen")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Generate all 2 · about $0.08" })).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Generate · about $0.06" }));
  await waitFor(() => expect(bodyOf(fetch, generatePath(one))).toEqual({ price: 0.06, prompt: "scene a", size: "1792x1024" }));
});

it("switches between Standard 1.5K, HD 2K and 3K while keeping the picked shape", async () => {
  const sizes = [
    { size: "2688x896", price: 0.02 },
    { size: "1536x1536", price: 0.02 },
    { size: "3456x1152", price: 0.035 },
    { size: "2048x2048", price: 0.035 },
    { size: "4896x1632", price: 0.079 },
    { size: "2880x2880", price: 0.079 },
  ];
  const one = { ...offer("a"), size: "1536x1536", price: 0.02, sizes };
  const { fetch } = show([one]);
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  await userEvent.click(screen.getByRole("radio", { name: "Strip 3:1" }));
  expect(screen.getByText("Seedream 5.5 · 2688x896")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "HD 2K · $0.035" }));
  expect(screen.getByText("Seedream 5.5 · 3456x1152")).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Strip 3:1" }).getAttribute("aria-checked")).toBe("true");
  await userEvent.click(screen.getByRole("button", { name: "3K · $0.079" }));
  expect(screen.getByText("Seedream 5.5 · 4896x1632")).toBeTruthy();
  expect(screen.getByRole("radio", { name: "Strip 3:1" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  await userEvent.click(screen.getByRole("button", { name: "Generate · about $0.079" }));
  await waitFor(() => expect(bodyOf(fetch, generatePath(one))).toEqual({ price: 0.079, prompt: "scene a", size: "4896x1632" }));
});

it("picks a shape with the arrow keys", async () => {
  show([{ ...offer("a"), sizes: shapes }]);
  screen.getByRole("radio", { name: "Square 1:1" }).focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("radio", { name: "Phone 9:16" }).getAttribute("aria-checked")).toBe("true");
});

it("shows no shapes when the provider takes no size", () => {
  show([offer("a")]);
  expect(screen.queryByRole("radiogroup")).toBeNull();
});

it("breaks the price down when reference pictures are attached", async () => {
  const sources = ["1".repeat(32), "2".repeat(32)];
  const sizes = [{ size: "2048x1152", price: 0.036 }, { size: "1536x1536", price: 0.036 }, { size: "2816x1584", price: 0.051 }];
  show([{ ...offer("a", 0.036), size: "2048x1152", edit_of: sources[0]!, edit_sources: sources, sizes }]);
  const receipt = () => screen.getByLabelText("Price breakdown").textContent;
  const standard = "New picture 1.5K$0.02Reference pictures 2 × $0.008$0.016Estimated total$0.036";
  expect(receipt()).toBe(standard);
  await userEvent.click(screen.getByRole("radio", { name: "Square 1:1" }));
  expect(receipt()).toBe(standard);
  await userEvent.click(screen.getByRole("button", { name: /^HD 2K/ }));
  expect(receipt()).toContain("New picture HD 2K$0.035");
  expect(screen.getByRole("button", { name: "Generate · about $0.051" })).toBeTruthy();
});

it("shows no breakdown without reference pictures", () => {
  show([offer("a")]);
  expect(screen.queryByLabelText("Price breakdown")).toBeNull();
});
