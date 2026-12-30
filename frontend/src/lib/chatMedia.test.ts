import { describe, expect, it } from "vitest";
import type { ImageRef, Message, VideoRef } from "../types";
import { collectChatMedia, filterAndSortMedia, formatDuration, groupMediaByDate, mediaDateLabel } from "./chatMedia";

const IMG_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const IMG_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const IMG_C = "cccccccccccccccccccccccccccccccc";
const VID_1 = "11111111111111111111111111111111";

function img(overrides: Partial<ImageRef> & Pick<ImageRef, "id">): ImageRef {
  return {
    media_type: "image/png",
    prompt: null,
    model: null,
    size: null,
    scene: false,
    edit_of: null,
    edit_sources: [],
    character_ids: [],
    created: null,
    ...overrides,
  };
}

function vid(overrides: Partial<VideoRef> & Pick<VideoRef, "id">): VideoRef {
  return {
    media_type: "video/mp4",
    prompt: null,
    model: null,
    resolution: null,
    ratio: null,
    duration: null,
    audio: true,
    source_image: null,
    source_images: [],
    source_videos: [],
    filename: null,
    created: null,
    ...overrides,
  };
}

function msg(overrides: Partial<Message> & Pick<Message, "role" | "content">): Message {
  return {
    created: "2026-12-27T12:00:00Z",
    images: [],
    failed_images: [],
    proposed_images: [],
    videos: [],
    failed_videos: [],
    proposed_videos: [],
    system_note: null,
    brainstorm: null,
    sources: [],
    query: null,
    ...overrides,
  };
}

describe("collectChatMedia", () => {
  it("returns empty when chatId is null or no media exists", () => {
    expect(collectChatMedia(null, [msg({ role: "user", content: "hi" })])).toEqual([]);
    expect(collectChatMedia("c1", [msg({ role: "user", content: "hi" })])).toEqual([]);
  });

  it("collects user and assistant images and videos in reading order", () => {
    const messages: Message[] = [
      msg({
        role: "user",
        content: "Here is my photo",
        created: "2026-12-26T10:00:00Z",
        images: [img({ id: IMG_A, media_type: "image/jpeg" })],
      }),
      msg({
        role: "assistant",
        content: `First [[img:${IMG_C}]] then [[vid:${VID_1}]] then [[img:${IMG_B}]]`,
        created: "2026-12-26T10:01:00Z",
        images: [
          img({ id: IMG_B, prompt: "Second picture", model: "seedream", size: "1024x1024" }),
          img({ id: IMG_C, media_type: "image/webp", prompt: "First picture" }),
        ],
        videos: [
          vid({
            id: VID_1,
            prompt: "Harbour waves",
            model: "dreamina-seedance-2-6-flash-261215",
            resolution: "720p",
            ratio: "16:9",
            duration: 5,
          }),
        ],
      }),
    ];

    const media = collectChatMedia("c1", messages);
    expect(media.map((m) => m.id)).toEqual([IMG_A, IMG_C, VID_1, IMG_B]);
    expect(media[0]).toMatchObject({
      kind: "image",
      role: "user",
      turnIndex: 0,
      messageIndex: 0,
      url: `/api/chats/c1/images/${IMG_A}`,
      filename: `lumio-${IMG_A.slice(0, 8)}.jpg`,
      meta: "Uploaded image",
    });
    expect(media[1]).toMatchObject({
      kind: "image",
      role: "assistant",
      turnIndex: 0,
      messageIndex: 1,
      prompt: "First picture",
      filename: `lumio-${IMG_C.slice(0, 8)}.webp`,
    });
    expect(media[2]).toMatchObject({
      kind: "video",
      role: "assistant",
      turnIndex: 0,
      duration: 5,
      url: `/api/chats/c1/videos/${VID_1}`,
    });
    expect(media[2]?.meta).toContain("720p");
    expect(media[3]?.meta).toContain("1024×1024");
  });
});

describe("filterAndSortMedia", () => {
  it("filters by kind and switches between newest and oldest order", () => {
    const messages: Message[] = [
      msg({ role: "user", content: "one", images: [img({ id: IMG_A })] }),
      msg({
        role: "assistant",
        content: `[[vid:${VID_1}]] [[img:${IMG_B}]]`,
        images: [img({ id: IMG_B })],
        videos: [vid({ id: VID_1 })],
      }),
    ];
    const all = collectChatMedia("c1", messages);
    expect(filterAndSortMedia(all, "all", "oldest").map((i) => i.id)).toEqual([IMG_A, VID_1, IMG_B]);
    expect(filterAndSortMedia(all, "all", "newest").map((i) => i.id)).toEqual([IMG_B, VID_1, IMG_A]);
    expect(filterAndSortMedia(all, "image", "newest").map((i) => i.id)).toEqual([IMG_B, IMG_A]);
    expect(filterAndSortMedia(all, "video", "newest").map((i) => i.id)).toEqual([VID_1]);
  });
});

describe("date grouping and duration formatting", () => {
  it("groups media into Today, Yesterday, Previous 7 days, and Month Year", () => {
    const now = new Date("2026-12-27T15:00:00");
    expect(mediaDateLabel("2026-12-27T09:00:00", now)).toBe("Today");
    expect(mediaDateLabel("2026-12-26T22:00:00", now)).toBe("Yesterday");
    expect(mediaDateLabel("2026-12-22T12:00:00", now)).toBe("Previous 7 days");
    expect(mediaDateLabel("2026-10-05T12:00:00", now)).toBe("October 2026");
    expect(mediaDateLabel("not-a-date", now)).toBe("Earlier");

    const messages: Message[] = [
      msg({ role: "user", content: "old", created: "2026-12-26T10:00:00", images: [img({ id: IMG_A })] }),
      msg({ role: "assistant", content: `[[img:${IMG_B}]]`, created: "2026-12-27T10:00:00", images: [img({ id: IMG_B })] }),
    ];
    const items = filterAndSortMedia(collectChatMedia("c1", messages), "all", "newest");
    const groups = groupMediaByDate(items, now);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday"]);
  });

  it("formats video durations cleanly", () => {
    expect(formatDuration(5)).toBe("0:05");
    expect(formatDuration(65)).toBe("1:05");
    expect(formatDuration(null)).toBeNull();
    expect(formatDuration(-1)).toBeNull();
  });
});
