// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aspectOf, imageMetaText, isAutoSize, withOfferCharacters } from "../lib/illustrations";
import { chatVideoBody, videoForm } from "../lib/videos";
import { canShareImageKey } from "../lib/providers";
import { seedreamReceipt } from "../lib/receipts";
import { beatapiSizeFor } from "../lib/seedream";
import { beatapiProfile, bodyOf, json, mockFetch, modelsRefreshed, ownProfile, renderWithClient, seedreamProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Character, ProposedImage } from "../types";
import { ProposedImageCard } from "./ProposedImageCard";
import { ProvidersDialog } from "./ProvidersDialog";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const id = "a".repeat(32);
const offer: ProposedImage = {
  id, profile_id: "b", image_provider: "beatapi", prompt: "a pier", model: "seedream-5.5", size: "1K 1:1", price: 0.0263, reference_fee: 0.0057,
  suggested: false, edit_of: null, edit_sources: ["1".repeat(32), "2".repeat(32)], character_ids: [], character_names: [], character_ref_count: 0,
  scene: false, note: null, max_chars: 5000,
  sizes: [["1K", 0.0263], ["2K", 0.0378]].flatMap(([r, price]) => ["16:9", "1:1", "auto"].map((a) => ({ size: `${r} ${a}`, price: price as number }))),
};

it("prices each resolution on the card and sends the chosen size", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => (url.endsWith("/generate") ? json({ id: "c", messages: [] }) : json({ active: null, profiles: [] })));
  renderWithClient(<ProposedImageCard chatId="c" offer={offer} />);
  expect(screen.getByText("2 × $0.0057")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "2K · $0.0378" }));
  await user.click(screen.getByRole("radio", { name: "Wide 16:9" }));
  await user.click(screen.getByRole("button", { name: "Generate · about $0.0378" }));
  await waitFor(() => expect(bodyOf(fetch, `/api/chats/c/images/${id}/generate`)).toMatchObject({ price: 0.0378, size: "2K 16:9" }));
});

it("charges a toggled character's portraits at the offer's own fee", () => {
  const ann = { id: "ann", name: "Ann", images: [{}, {}] } as unknown as Character;
  const withAnn = { ...offer, character_ids: ["ann"], character_ref_count: 2, price: 0.0377 };
  expect(withOfferCharacters(withAnn, undefined, [], [ann])).toMatchObject({ price: 0.0263, totalRefs: 2 });
  expect(withOfferCharacters({ ...withAnn, reference_fee: 0, price: 0.017 }, undefined, [], [ann]).price).toBe(0.017);
});

it("shows free references on Beta", () => {
  expect(seedreamReceipt({ ...offer, model: "seedream-5.5-beta", reference_fee: 0 }, "3K 1:1", 0.06)?.rows).toEqual([
    { label: "New picture", detail: "3K", amount: "$0.06" },
    { label: "Reference pictures", detail: "2 included", amount: "Free" },
  ]);
});

it("reads BeatAPI sizes", () => {
  expect([aspectOf("2K 16:9"), aspectOf("2K auto"), isAutoSize("2K auto"), isAutoSize("2K 1:1")]).toEqual(["16 / 9", "1 / 1", true, false]);
  expect(imageMetaText({ model: "seedream-5.5-beta", size: "3K 3:4" })).toBe("Seedream 5.5 Beta · Vertical 3:4 · 3K");
  expect([beatapiSizeFor("seedream-5.5", "3K 3:4"), beatapiSizeFor("seedream-5.5-beta", "3K 3:4"), beatapiSizeFor("seedream-5.5", "1024x1024")])
    .toEqual(["2K 3:4", "3K 3:4", "1.5K 1:1"]);
});

it("lends keys only within the same service", () => {
  const images = { ...seedreamProfile, image_provider: "beatapi" as const };
  expect([beatapiProfile, images, seedreamProfile].map((p) => canShareImageKey(p, "beatapi"))).toEqual([true, true, false]);
  expect([beatapiProfile, images, seedreamProfile].map((p) => canShareImageKey(p, "modelark"))).toEqual([false, false, true]);
  const form = { ...videoForm(null, "beatapi"), beatapiKey: "typed", keyFrom: "ba" };
  expect(chatVideoBody(form, "beatapi")).toMatchObject({ video_key_profile: "" });
  expect(chatVideoBody({ ...form, keyFrom: "" }, "beatapi")).not.toHaveProperty("beatapi_key");
});

it.each([
  { image_provider: "modelark" as const, image_key_profile: "s", video_provider: "beatapi" as const, video_model: "happywan" },
  { image_provider: "beatapi" as const, image_model: "seedream-5.5", image_size: "2K 1:1" as const, image_key_profile: "ba", video_provider: "modelark" as const },
])("still sees its own key for one service while it borrows the other: $image_provider", async (borrowing) => {
  const user = userEvent.setup();
  const own = { ...ownProfile, modelark_configured: true, beatapi_configured: true, ...borrowing };
  mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "own", models: [], profiles: [own, beatapiProfile, seedreamProfile] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click((await screen.findAllByRole("button", { name: "Edit" }))[0]!);
  await modelsRefreshed();
  await user.type(screen.getByLabelText("Name"), " 2");
  expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(false);
});

it("reuses the BeatAPI video key and picks the model in a chat provider", async () => {
  const user = userEvent.setup();
  const own = { ...ownProfile, image_model: "img" };
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "own", models: [], profiles: [own, beatapiProfile] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click((await screen.findAllByRole("button", { name: "Edit" }))[0]!);
  await modelsRefreshed();
  await user.click(within(screen.getByRole("group", { name: "Illustration provider" })).getByRole("button", { name: "BeatAPI" }));
  expect(screen.queryByLabelText("BeatAPI API key")).toBeNull();
  await user.click(screen.getByText("Illustrations"));
  await user.click(screen.getByRole("button", { name: /Image model/ }));
  await user.click(await screen.findByRole("option", { name: "Seedream 5.5 Beta" }));
  await user.click(screen.getByRole("button", { name: /Image resolution/ }));
  await user.click(await screen.findByRole("option", { name: "3K" }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/profiles/own")).toMatchObject({
    image_provider: "beatapi", image_model: "seedream-5.5-beta", image_size: "3K 1:1", image_key_profile: "ba", profile_image_model: "img" }));
});
