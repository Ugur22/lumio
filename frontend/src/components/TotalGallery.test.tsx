// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { chatKey } from "../hooks/useChats";
import { useNotifications } from "../store/notifications";
import { useStream } from "../store/stream";
import { json, mockFetch, ownProfile, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { MediaItem } from "../types";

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

function setupApp(mediaItems: MediaItem[], chatsById: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  const chatSummaries = Object.values(chatsById).map((c) => {
    const chat = c as { id: string; title: string; updated: string };
    return { id: chat.id, title: chat.title, updated: chat.updated, message_count: 2 };
  });

  const fetched = mockFetch((url) => {
    if (url.endsWith("/trial")) return json({ enrolled: false });
    if (url.endsWith("/profiles")) return json({ active: ownProfile.id, profiles: [ownProfile] });
    if (url.endsWith("/media/stats")) {
      const images = mediaItems.filter((i) => i.kind === "image" && i.role === "assistant").length;
      const videos = mediaItems.filter((i) => i.kind === "video" && i.role === "assistant").length;
      return json({ images, videos });
    }
    if (url.includes("/api/media")) {
      const parsed = new URL(url, "http://localhost");
      const kind = parsed.searchParams.get("kind") ?? "all";
      const sort = parsed.searchParams.get("sort") ?? "newest";
      const q = (parsed.searchParams.get("q") ?? "").trim().toLowerCase();
      const limit = Number(parsed.searchParams.get("limit") ?? "60");
      const offset = Number(parsed.searchParams.get("offset") ?? "0");

      const ordered = sort === "oldest" ? [...mediaItems].reverse() : [...mediaItems];
      const matched = q
        ? ordered.filter(
            (i) =>
              (i.prompt ?? "").toLowerCase().includes(q) ||
              i.chat_title.toLowerCase().includes(q),
          )
        : ordered;
      const images = matched.filter((i) => i.kind === "image").length;
      const videos = matched.length - images;
      const filtered = kind === "all" ? matched : matched.filter((i) => i.kind === kind);
      const page = filtered.slice(offset, offset + limit);
      return json({
        items: page,
        total: filtered.length,
        images,
        videos,
        has_more: offset + page.length < filtered.length,
      });
    }
    if (url.endsWith("/chats")) return json(chatSummaries);
    if (url.includes("/chats?archived=true")) return json([]);
    for (const [id, chat] of Object.entries(chatsById)) {
      if (url.endsWith(`/chats/${id}`)) return json(chat);
    }
    if (url.endsWith("/context")) {
      return json({
        used: 100,
        window: 8192,
        source: "estimate",
        parts: { system: 50, bible: 0, lore: 0, summary: 0, history: 50 },
      });
    }
    return json({ now });
  });

  const { client } = renderWithClient(<App />);
  return { fetched, client };
}

describe("Total Media Gallery", () => {
  it("replaces the sidebar Visuals button with Gallery and shows an empty state when no media exists", async () => {
    const user = userEvent.setup();
    setupApp([]);

    const galleryBtn = await screen.findByRole("button", { name: "Gallery" });
    expect(screen.queryByRole("button", { name: "Visuals" })).toBeNull();

    await user.click(galleryBtn);
    const dialog = await screen.findByRole("dialog", { name: "Gallery" });
    expect(within(dialog).getByText("No media yet")).toBeTruthy();
  });

  it("filters, searches, opens lightbox with chat attribution, and jumps straight to the source chat", async () => {
    const user = userEvent.setup();
    const now = new Date().toISOString();

    const harbourChat = {
      id: "c1",
      title: "Harbour story",
      created: now,
      updated: now,
      bible: "",
      lore: [],
      summary: "",
      summary_upto: 0,
      system_prompt: "",
      messages: [
        {
          role: "user",
          content: "Here is my sketch",
          created: now,
          images: [{ id: IMG_1, media_type: "image/png", edit_sources: [], scene: false }],
          videos: [],
          sources: [],
        },
        {
          role: "assistant",
          content: `Rainy scene [[img:${IMG_2}]]`,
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
          videos: [],
          sources: [],
        },
      ],
    };

    const lanternChat = {
      id: "c2",
      title: "Lantern reel",
      created: now,
      updated: now,
      bible: "",
      lore: [],
      summary: "",
      summary_upto: 0,
      system_prompt: "",
      messages: [
        { role: "user", content: "Animate it", created: now, images: [], videos: [], sources: [] },
        {
          role: "assistant",
          content: `Here is the clip [[vid:${VID_1}]]`,
          created: now,
          images: [],
          videos: [
            {
              id: VID_1,
              media_type: "video/mp4",
              prompt: "Lantern swaying in fog",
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
      ],
    };

    const base = (over: Partial<MediaItem> & Pick<MediaItem, "id" | "kind" | "chat_id" | "chat_title" | "role" | "message_index" | "media_type">): MediaItem => ({
      archived: false,
      created: now,
      prompt: null,
      model: null,
      size: null,
      resolution: null,
      ratio: null,
      duration: null,
      audio: null,
      edit_of: null,
      edit_sources: [],
      filename: null,
      ...over,
    });

    const mediaItems: MediaItem[] = [
      base({
        id: VID_1,
        kind: "video",
        chat_id: "c2",
        chat_title: "Lantern reel",
        role: "assistant",
        message_index: 1,
        media_type: "video/mp4",
        prompt: "Lantern swaying in fog",
        model: "dreamina-seedance-2-6-flash-261215",
        resolution: "720p",
        ratio: "16:9",
        duration: 5,
        audio: true,
      }),
      base({
        id: IMG_2,
        kind: "image",
        chat_id: "c1",
        chat_title: "Harbour story",
        role: "assistant",
        message_index: 1,
        media_type: "image/png",
        prompt: "Rainy harbour pier at midnight",
        model: "seedream",
        size: "1024x1024",
      }),
      base({
        id: IMG_1,
        kind: "image",
        chat_id: "c1",
        chat_title: "Harbour story",
        role: "user",
        message_index: 0,
        media_type: "image/png",
      }),
    ];

    setupApp(mediaItems, { c1: harbourChat, c2: lanternChat });

    await user.click(await screen.findByRole("button", { name: "Gallery" }));
    const dialog = await screen.findByRole("dialog", { name: "Gallery" });

    expect(await within(dialog).findByText("3 items")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Photos 2/ })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: /Videos 1/ })).toBeTruthy();

    // Filter to Photos only.
    await user.click(within(dialog).getByRole("button", { name: /Photos 2/ }));
    expect(await within(dialog).findByText("2 items")).toBeTruthy();

    // Search by prompt.
    const search = within(dialog).getByRole("searchbox", { name: "Search gallery by prompt or chat" });
    await user.type(search, "midnight");
    expect(await within(dialog).findByText("1 item")).toBeTruthy();

    // Open image in lightbox: shows source chat pill & Open chat button.
    await user.click(within(dialog).getByRole("button", { name: /Open Illustration: Rainy harbour.*Harbour story/ }));
    const viewer = await screen.findByRole("dialog", { name: /Media viewer \(1 of 1\)/ });
    expect(within(viewer).getByRole("button", { name: "Harbour story" })).toBeTruthy();

    // Jump straight to the chat where the image came from.
    await user.click(within(viewer).getByRole("button", { name: "Open chat Harbour story" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Media viewer/ })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Gallery" })).toBeNull());
    expect(await screen.findByRole("heading", { name: "Harbour story" })).toBeTruthy();
    await waitFor(() => expect(scrollIntoViewMock).toHaveBeenCalled());
  });

  it("picks up a new picture with one request when a chat changes", async () => {
    const picture = (id: string): MediaItem => ({
      id, kind: "image", media_type: "image/png", chat_id: "c1", chat_title: "Harbour story", archived: false,
      role: "assistant", message_index: 1, created: new Date().toISOString(), edit_sources: [],
    } as unknown as MediaItem);
    const mediaItems = [picture(IMG_1)];
    const { fetched, client } = setupApp(mediaItems);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Gallery" }));
    const dialog = await screen.findByRole("dialog", { name: "Gallery" });
    await within(dialog).findByText("1 item");
    const listed = () => fetched.mock.calls.filter(([url]) => String(url).includes("/api/media?")).length;
    const before = listed();

    mediaItems.push(picture(IMG_2));
    act(() => {
      client.setQueryData(chatKey("c1"), { id: "c1", messages: [] });
    });
    expect(await within(dialog).findByText("2 items")).toBeTruthy();
    expect(listed()).toBe(before + 1);
  });
});
