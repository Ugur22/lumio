// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { useNotifications } from "../store/notifications";
import { useStream } from "../store/stream";
import { json, mockFetch, ownProfile, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";

const IMG_1 = "11111111111111111111111111111111";
const IMG_2 = "22222222222222222222222222222222";
const VID_1 = "33333333333333333333333333333333";

let scrollIntoViewMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  scrollIntoViewMock = vi.fn();
  vi.stubGlobal("scrollTo", () => undefined);
  Element.prototype.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = scrollIntoViewMock as unknown as typeof Element.prototype.scrollIntoView;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useStream.getState().clearAll();
  useNotifications.getState().clear();
});

function setupChat(messages: unknown[]) {
  const now = new Date().toISOString();
  const chat = {
    id: "c1",
    title: "Harbour story",
    created: now,
    updated: now,
    bible: "",
    lore: [],
    summary: "",
    summary_upto: 0,
    system_prompt: "",
    messages,
  };
  mockFetch((url) => {
    if (url.endsWith("/trial")) return json({ enrolled: false });
    if (url.endsWith("/profiles")) return json({ active: ownProfile.id, profiles: [ownProfile] });
    if (url.endsWith("/chats")) return json([{ id: chat.id, title: chat.title, updated: chat.updated }]);
    if (url.endsWith(`/chats/${chat.id}`)) return json(chat);
    if (url.endsWith("/context")) {
      return json({
        used: 100,
        window: 8192,
        source: "estimate",
        parts: { system: 50, bible: 0, lore: 0, summary: 0, history: 50 },
      });
    }
    return json({});
  });
  return renderWithClient(<App />);
}

describe("Chat Media Gallery", () => {
  it("hides the header Media button when a chat has no images or videos", async () => {
    const user = userEvent.setup();
    setupChat([
      { role: "user", content: "Hello", created: new Date().toISOString(), images: [], videos: [], sources: [] },
      { role: "assistant", content: "Hi there!", created: new Date().toISOString(), images: [], videos: [], sources: [] },
    ]);

    await user.click(await screen.findByRole("button", { name: "Harbour story" }));
    await screen.findByText("Hi there!");
    expect(screen.queryByRole("button", { name: /Media gallery/ })).toBeNull();
  });

  it("opens the gallery drawer, filters photos and videos, navigates lightbox, and jumps to message", async () => {
    const user = userEvent.setup();
    const now = new Date().toISOString();
    setupChat([
      {
        role: "user",
        content: "Check this reference",
        created: now,
        images: [{ id: IMG_1, media_type: "image/png", edit_sources: [], scene: false }],
        videos: [],
        sources: [],
      },
      {
        role: "assistant",
        content: `Here is the illustration [[img:${IMG_2}]] and video [[vid:${VID_1}]]`,
        created: now,
        images: [
          {
            id: IMG_2,
            media_type: "image/png",
            prompt: "Rainy harbour pier at midnight",
            model: "seedream",
            size: "1024x1024",
            edit_sources: [],
            scene: false,
          },
        ],
        videos: [
          {
            id: VID_1,
            media_type: "video/mp4",
            prompt: "Lantern swaying in the fog",
            model: "dreamina-seedance-2-6-flash-261215",
            resolution: "720p",
            ratio: "16:9",
            duration: 5,
            audio: true,
            source_images: [],
            source_videos: [],
          },
        ],
        sources: [],
      },
    ]);

    await user.click(await screen.findByRole("button", { name: "Harbour story" }));
    const galleryBtn = await screen.findByRole("button", { name: "Media gallery (3 items)" });
    await user.click(galleryBtn);

    // Drawer opens showing Today group and filter pills (since both images & videos exist).
    const drawer = await screen.findByRole("dialog", { name: "Media" });
    expect(within(drawer).getByText("3 items")).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: /Photos 2/ })).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: /Videos 1/ })).toBeTruthy();

    // Filter to Photos only.
    await user.click(within(drawer).getByRole("button", { name: /Photos 2/ }));
    expect(within(drawer).getByText("2 items")).toBeTruthy();

    // Open first photo in lightbox (newest first -> IMG_2).
    await user.click(within(drawer).getByRole("button", { name: /Open Illustration: Rainy harbour/ }));
    const viewer = await screen.findByRole("dialog", { name: /Media viewer \(1 of 2\)/ });
    expect(within(viewer).getByText("1 / 2")).toBeTruthy();
    expect(within(viewer).getByText("Rainy harbour pier at midnight")).toBeTruthy();

    // Keyboard arrow moves to the next photo (IMG_1).
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(within(viewer).getByText("2 / 2")).toBeTruthy());

    // Filmstrip click jumps back to item 1.
    await user.click(within(viewer).getByRole("tab", { name: "View item 1 of 2" }));
    await waitFor(() => expect(within(viewer).getByText("1 / 2")).toBeTruthy());

    // Go to message closes both lightbox and drawer and scrolls chat to the target element.
    await user.click(within(viewer).getByRole("button", { name: "Go to message" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Media viewer/ })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Media" })).toBeNull());
    expect(scrollIntoViewMock).toHaveBeenCalled();
  });

  it("opens the chat-wide lightbox directly from an inline image with a button to view All media", async () => {
    const user = userEvent.setup();
    const now = new Date().toISOString();
    setupChat([
      {
        role: "user",
        content: "First shot",
        created: now,
        images: [{ id: IMG_1, media_type: "image/png", edit_sources: [], scene: false }],
        videos: [],
        sources: [],
      },
      {
        role: "assistant",
        content: `Second shot [[img:${IMG_2}]]`,
        created: now,
        images: [{ id: IMG_2, media_type: "image/png", prompt: "Harbour fog", edit_sources: [], scene: false }],
        videos: [],
        sources: [],
      },
    ]);

    await user.click(await screen.findByRole("button", { name: "Harbour story" }));
    const inlineThumb = await screen.findByRole("button", { name: "View attached image 1 full size" });
    await user.click(inlineThumb);

    const viewer = await screen.findByRole("dialog", { name: /Media viewer \(1 of 2\)/ });
    const allMediaBtn = within(viewer).getByRole("button", { name: "All media" });
    await user.click(allMediaBtn);

    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Media viewer/ })).toBeNull());
    expect(await screen.findByRole("dialog", { name: "Media" })).toBeTruthy();
  });
});
