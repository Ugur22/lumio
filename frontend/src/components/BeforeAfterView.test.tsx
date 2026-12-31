// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MODELARK_MODEL } from "../lib/providers";
import * as stitchImages from "../lib/stitchImages";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, ownProfile, renderWithClient, seedreamProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { ProposedImage } from "../types";
import { ReplyBody } from "./ReplyBody";
import { Turn } from "./Turn";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const BEFORE_ID = "a".repeat(32);
const AFTER_ID = "b".repeat(32);
const OFFER_1 = "c".repeat(32);
const OFFER_2 = "d".repeat(32);

it("renders a linked Before/After pair side-by-side with slider toggle and stitched download", async () => {
  const user = userEvent.setup();
  const downloadSpy = vi.spyOn(stitchImages, "downloadSideBySide").mockResolvedValue();
  mockFetch(() => json({ active: "s", profiles: [seedreamProfile] }));

  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${BEFORE_ID}]]\n\n[[img:${AFTER_ID}]]`}
      illustrations={[
        { id: BEFORE_ID, url: `/api/chats/c/images/${BEFORE_ID}`, prompt: "quiet room" },
        { id: AFTER_ID, url: `/api/chats/c/images/${AFTER_ID}`, prompt: "turn lights on", editOf: BEFORE_ID },
      ]}
    />,
  );

  // Side-by-side is the default view for a linked before/after pair on the same reply.
  expect(screen.getByRole("button", { name: "Side by side" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByAltText("Illustration 2 (before)").getAttribute("src")).toBe(`/api/chats/c/images/${BEFORE_ID}`);
  expect(screen.getByAltText("Illustration 2 (after)").getAttribute("src")).toBe(`/api/chats/c/images/${AFTER_ID}`);

  // Switch to interactive slider and move split position.
  await user.click(screen.getByRole("button", { name: "Slider" }));
  const range = screen.getByRole("slider", { name: "Before and after split" }) as HTMLInputElement;
  expect(range.value).toBe("50");
  fireEvent.change(range, { target: { value: "25" } });
  expect(screen.getByAltText("Illustration 2 (before)").style.clipPath).toBe("inset(0 75% 0 0)");

  // Switch to After only.
  await user.click(screen.getByRole("button", { name: "After only" }));
  expect(screen.queryByAltText("Illustration 2 (before)")).toBeNull();
  expect(screen.getByAltText("Illustration 2").getAttribute("src")).toBe(`/api/chats/c/images/${AFTER_ID}`);

  // Trigger stitched PNG download.
  await user.click(screen.getByRole("button", { name: "Download side-by-side" }));
  await waitFor(() =>
    expect(downloadSpy).toHaveBeenCalledWith(
      `/api/chats/c/images/${BEFORE_ID}`,
      `/api/chats/c/images/${AFTER_ID}`,
      `before-after-${AFTER_ID.slice(0, 8)}.png`,
    ),
  );
});

it("keeps a single image made from a reference photo as a single image unless Compare is clicked", async () => {
  const user = userEvent.setup();
  mockFetch(() => json({ active: "s", profiles: [seedreamProfile] }));

  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${AFTER_ID}]]`}
      illustrations={[{ id: AFTER_ID, url: `/api/chats/c/images/${AFTER_ID}`, prompt: "portrait from ref", editOf: BEFORE_ID }]}
    />,
  );

  expect(screen.queryByRole("group", { name: "Comparison view" })).toBeNull();
  expect(screen.getByAltText("Illustration 1").getAttribute("src")).toBe(`/api/chats/c/images/${AFTER_ID}`);

  await user.click(screen.getByRole("button", { name: "Compare before/after" }));
  expect(screen.getByRole("group", { name: "Comparison view" })).toBeTruthy();
  expect(screen.getByAltText("Illustration 1 (before)").getAttribute("src")).toBe(`/api/chats/c/images/${BEFORE_ID}`);
});

it("falls back to After only when the before image has expired", () => {
  mockFetch(() => json({ active: "s", profiles: [seedreamProfile] }));
  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${BEFORE_ID}]]\n\n[[img:${AFTER_ID}]]`}
      illustrations={[
        { id: BEFORE_ID, url: `/api/chats/c/images/${BEFORE_ID}`, prompt: "day version" },
        { id: AFTER_ID, url: `/api/chats/c/images/${AFTER_ID}`, prompt: "night version", editOf: BEFORE_ID },
      ]}
    />,
  );
  fireEvent.error(screen.getByAltText("Illustration 2 (before)"));
  expect(screen.queryByRole("group", { name: "Comparison view" })).toBeNull();
  expect(screen.getByAltText("Illustration 2").getAttribute("src")).toBe(`/api/chats/c/images/${AFTER_ID}`);
});

it("offers Make an After on generated and uploaded images for ModelArk profiles", async () => {
  const user = userEvent.setup();
  const modelarkChat = { ...ownProfile, id: "m", image_provider: "modelark" as const, image_model: MODELARK_MODEL, modelark_configured: true };
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "m", profiles: [modelarkChat] });
    if (url === "/api/chats/c") return json({ id: "c", profile_id: "m", messages: [] });
    if (url === "/api/chats/c/scene") return json({ id: "c", profile_id: "m", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });

  renderWithClient(
    <Turn
      question="here is the room"
      images={[`/api/chats/c/images/${BEFORE_ID}`]}
      reply={{ kind: "text", content: "Looks cozy.", chatId: "c", seq: 1 }}
    />,
  );

  await user.click(await screen.findByRole("button", { name: "Make an After" }));
  await user.type(screen.getByLabelText("What changes in the After shot"), "turn the warm lamp on");
  await user.click(screen.getByRole("button", { name: "Prepare After" }));

  await waitFor(() =>
    expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({
      seq: 1,
      prompt: "turn the warm lamp on",
      edit_of: BEFORE_ID,
    }),
  );
});

const baseOffer: ProposedImage = {
  id: OFFER_1,
  profile_id: "s",
  image_provider: "modelark",
  prompt: "A quiet living room in daylight",
  model: MODELARK_MODEL,
  size: "1536x1536",
  price: 0.02,
  reference_fee: null,
  suggested: false,
  edit_of: null,
  edit_sources: [],
  character_ids: [],
  character_names: [],
  character_ref_count: 0,
  scene: false,
  note: null,
  max_chars: 5000,
  sizes: [
    { size: "1536x1536", price: 0.02 },
    { size: "1152x2048", price: 0.02 },
  ],
};

const queuedAfterOffer: ProposedImage = {
  ...baseOffer,
  id: OFFER_2,
  prompt: "Warm floor lamp turned on at night",
  price: 0.028,
  edit_of: BEFORE_ID,
  edit_sources: [BEFORE_ID],
  sizes: [
    { size: "1536x1536", price: 0.028 },
    { size: "1152x2048", price: 0.028 },
  ],
};

it("chains Before and After automatically in Generate both mode", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => {
    if (url === `/api/chats/c/images/${OFFER_1}/generate`) {
      return json({
        id: "c",
        title: "Test",
        messages: [
          { role: "user", content: "living room", images: [] },
          { role: "assistant", content: `[[img:${BEFORE_ID}]]`, images: [{ id: BEFORE_ID, media_type: "image/png" }], proposed_images: [] },
        ],
      });
    }
    if (url === "/api/chats/c/scene") {
      return json({
        id: "c",
        title: "Test",
        messages: [
          { role: "user", content: "living room", images: [] },
          {
            role: "assistant",
            content: `[[img:${BEFORE_ID}]]\n\n[[img:${OFFER_2}]]`,
            images: [{ id: BEFORE_ID, media_type: "image/png" }],
            proposed_images: [queuedAfterOffer],
          },
        ],
      });
    }
    if (url === `/api/chats/c/images/${OFFER_2}/generate`) {
      return json({
        id: "c",
        title: "Test",
        messages: [
          { role: "user", content: "living room", images: [] },
          {
            role: "assistant",
            content: `[[img:${BEFORE_ID}]]\n\n[[img:${AFTER_ID}]]`,
            images: [
              { id: BEFORE_ID, media_type: "image/png" },
              { id: AFTER_ID, media_type: "image/png", edit_of: BEFORE_ID },
            ],
            proposed_images: [],
          },
        ],
      });
    }
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[img:${OFFER_1}]]`} proposedImages={[baseOffer]} />);
  await user.click(screen.getByRole("checkbox", { name: /Chain an After shot/ }));
  expect(screen.getByText("Before & After ready to generate")).toBeTruthy();

  const btn = screen.getByRole("button", { name: "Generate pair · about $0.048" }) as HTMLButtonElement;
  expect(btn.disabled).toBe(true);

  await user.click(screen.getByRole("radio", { name: "Phone 9:16" }));
  await user.type(screen.getByLabelText("What changes in the After shot"), "Warm floor lamp turned on at night");
  expect(btn.disabled).toBe(false);

  await user.click(btn);

  await waitFor(() => expect(bodyOf(fetch, `/api/chats/c/images/${OFFER_2}/generate`)).toBeTruthy());
  expect(bodyOf(fetch, `/api/chats/c/images/${OFFER_1}/generate`)).toEqual({
    price: 0.02,
    prompt: "A quiet living room in daylight",
    size: "1152x2048",
  });
  expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({
    seq: 1,
    prompt: "Warm floor lamp turned on at night",
    edit_of: BEFORE_ID,
  });
  expect(bodyOf(fetch, `/api/chats/c/images/${OFFER_2}/generate`)).toEqual({
    price: 0.028,
    prompt: "Warm floor lamp turned on at night",
    size: "1152x2048",
  });
});

it("stops after queuing After when Check Before first is selected", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => {
    if (url === `/api/chats/c/images/${OFFER_1}/generate`) {
      return json({
        id: "c",
        title: "Test",
        messages: [
          { role: "user", content: "living room", images: [] },
          { role: "assistant", content: `[[img:${BEFORE_ID}]]`, images: [{ id: BEFORE_ID, media_type: "image/png" }], proposed_images: [] },
        ],
      });
    }
    if (url === "/api/chats/c/scene") {
      return json({
        id: "c",
        title: "Test",
        messages: [
          { role: "user", content: "living room", images: [] },
          {
            role: "assistant",
            content: `[[img:${BEFORE_ID}]]\n\n[[img:${OFFER_2}]]`,
            images: [{ id: BEFORE_ID, media_type: "image/png" }],
            proposed_images: [queuedAfterOffer],
          },
        ],
      });
    }
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[img:${OFFER_1}]]`} proposedImages={[baseOffer]} />);
  await user.click(screen.getByRole("checkbox", { name: /Chain an After shot/ }));
  await user.click(screen.getByRole("button", { name: "Check Before first" }));
  await user.type(screen.getByLabelText("What changes in the After shot"), "Warm floor lamp turned on at night");
  await user.click(screen.getByRole("button", { name: "Generate Before · about $0.02" }));

  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({
    seq: 1,
    prompt: "Warm floor lamp turned on at night",
    edit_of: BEFORE_ID,
  }));
  expect(fetch.mock.calls.some(([url]) => url === `/api/chats/c/images/${OFFER_2}/generate`)).toBe(false);
});

it("displays generation settings (model, aspect ratio, resolution tier, pixels, references) under generated images", () => {
  mockFetch(() => json({ active: "s", profiles: [seedreamProfile] }));
  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${BEFORE_ID}]]\n\n[[img:${AFTER_ID}]]`}
      illustrations={[
        { id: BEFORE_ID, url: `/api/chats/c/images/${BEFORE_ID}`, prompt: "harbor", model: MODELARK_MODEL, size: "1152x2048" },
        { id: AFTER_ID, url: `/api/chats/c/images/${AFTER_ID}`, prompt: "harbor at dusk", model: MODELARK_MODEL, size: "2816x1584", editOf: BEFORE_ID },
      ]}
    />,
  );
  expect(screen.getByText("Seedream 5.5 · Phone 9:16 · 1.5K · 1152×2048")).toBeTruthy();
  expect(screen.getByText("Seedream 5.5 · Wide 16:9 · HD 2K · 2816×1584 · 1 reference")).toBeTruthy();
});

it("docks image actions immediately below the image above long collapsible prompts", async () => {
  const user = userEvent.setup();
  mockFetch(() => json({ active: "s", profiles: [seedreamProfile] }));
  const longPrompt =
    "A richly detailed sunlit coastal lighthouse perched on basalt cliffs above rolling Atlantic waves at golden hour, warm tungsten lantern beam cutting through sea mist, shot on medium-format film with crisp foreground wildflowers and distant fishing boats on the horizon.";

  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${AFTER_ID}]]`}
      illustrations={[{ id: AFTER_ID, url: `/api/chats/c/images/${AFTER_ID}`, prompt: longPrompt, editOf: BEFORE_ID }]}
    />,
  );

  const img = screen.getByAltText("Illustration 1");
  const actions = screen.getByRole("group", { name: "Illustration 1 actions" });
  const promptEl = screen.getByText(longPrompt);

  // Actions come directly after the image and before the prompt in DOM & tab order.
  expect(img.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(actions.compareDocumentPosition(promptEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // Long prompts clamp to 2 lines until expanded via the accessible toggle.
  expect(promptEl.className).toContain("line-clamp-2");
  const toggle = screen.getByRole("button", { name: "Show full prompt" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.getAttribute("aria-controls")).toBe(promptEl.id);

  await user.click(toggle);
  expect(promptEl.className).not.toContain("line-clamp-2");
  expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");

  // Short prompts do not show an unnecessary expand toggle.
  cleanup();
  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${BEFORE_ID}]]`}
      illustrations={[{ id: BEFORE_ID, url: `/api/chats/c/images/${BEFORE_ID}`, prompt: "quiet room" }]}
    />,
  );
  expect(screen.queryByRole("button", { name: "Show full prompt" })).toBeNull();
});

it("opens an enlarged side-by-side lightbox with mode toggle, download, and Escape close", async () => {
  const user = userEvent.setup();
  const downloadSpy = vi.spyOn(stitchImages, "downloadSideBySide").mockResolvedValue();
  mockFetch(() => json({ active: "s", profiles: [seedreamProfile] }));

  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[img:${BEFORE_ID}]]\n\n[[img:${AFTER_ID}]]`}
      illustrations={[
        { id: BEFORE_ID, url: `/api/chats/c/images/${BEFORE_ID}`, prompt: "quiet room" },
        { id: AFTER_ID, url: `/api/chats/c/images/${AFTER_ID}`, prompt: "turn lights on", editOf: BEFORE_ID },
      ]}
    />,
  );

  await user.click(screen.getByRole("button", { name: "Open side-by-side" }));
  const dialog = screen.getByRole("dialog", { name: "Illustration 2 side-by-side comparison" });
  expect(within(dialog).getByAltText("Illustration 2 (before)").getAttribute("src")).toBe(`/api/chats/c/images/${BEFORE_ID}`);
  expect(within(dialog).getByAltText("Illustration 2 (after)").getAttribute("src")).toBe(`/api/chats/c/images/${AFTER_ID}`);

  // Switch to fullscreen slider mode inside the dialog.
  await user.click(within(dialog).getByRole("button", { name: "Slider" }));
  expect(within(dialog).getByRole("slider", { name: "Before and after split" })).toBeTruthy();

  // Trigger download from the fullscreen HUD.
  await user.click(within(dialog).getByRole("button", { name: "Download side-by-side" }));
  await waitFor(() =>
    expect(downloadSpy).toHaveBeenCalledWith(
      `/api/chats/c/images/${BEFORE_ID}`,
      `/api/chats/c/images/${AFTER_ID}`,
      `before-after-${AFTER_ID.slice(0, 8)}.png`,
    ),
  );

  // Close cleanly with Escape.
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Illustration 2 side-by-side comparison" })).toBeNull());
});
