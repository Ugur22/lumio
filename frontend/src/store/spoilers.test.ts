// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { Chat, ImageRef, Message, VideoRef } from "../types";
import { useSpoilers, veilNewGeneratedMedia } from "./spoilers";

const OLD_IMG = "11111111111111111111111111111111";
const NEW_IMG = "22222222222222222222222222222222";
const USER_IMG = "33333333333333333333333333333333";
const NEW_VID = "44444444444444444444444444444444";

function img(id: string): ImageRef {
  return {
    id,
    media_type: "image/png",
    prompt: null,
    model: null,
    size: null,
    scene: false,
    edit_of: null,
    edit_sources: [],
    character_ids: [],
    created: null,
  };
}

function vid(id: string): VideoRef {
  return {
    id,
    media_type: "video/mp4",
    prompt: null,
    model: null,
    resolution: null,
    ratio: null,
    duration: 5,
    audio: true,
    source_image: null,
    source_images: [],
    source_videos: [],
    filename: null,
    created: null,
  };
}

function chatWith(messages: Message[]): Chat {
  return {
    id: "c1",
    title: "Test",
    created: "2026-12-27T12:00:00Z",
    updated: "2026-12-27T12:00:00Z",
    messages,
    bible: "",
    lore: [],
    summary: "",
    summary_upto: 0,
    system_prompt: "",
    temperature: null,
    top_p: null,
    frequency_penalty: null,
    max_tokens: null,
    model: null,
    context_window: null,
    profile_id: null,
    last_usage: null,
    pinned: false,
    archived: false,
    archived_at: null,
  };
}

function msg(role: "user" | "assistant", images: ImageRef[] = [], videos: VideoRef[] = []): Message {
  return {
    role,
    content: "",
    created: "2026-12-27T12:00:00Z",
    images,
    failed_images: [],
    proposed_images: [],
    videos,
    failed_videos: [],
    proposed_videos: [],
    system_note: null,
    brainstorm: null,
    sources: [],
    query: null,
  };
}

beforeEach(() => {
  localStorage.clear();
  useSpoilers.getState().reset(true);
});

describe("useSpoilers", () => {
  it("veils only newly generated assistant images and videos, ignoring old and user-uploaded media", () => {
    const prev = chatWith([msg("assistant", [img(OLD_IMG)])]);
    const next = chatWith([
      msg("user", [img(USER_IMG)]),
      msg("assistant", [img(OLD_IMG), img(NEW_IMG)], [vid(NEW_VID)]),
    ]);

    const added = veilNewGeneratedMedia(prev, next);
    expect(added).toEqual([NEW_IMG, NEW_VID]);
    expect(useSpoilers.getState().veiled).toEqual({ [NEW_IMG]: true, [NEW_VID]: true });
    expect(useSpoilers.getState().veiled[OLD_IMG]).toBeUndefined();
    expect(useSpoilers.getState().veiled[USER_IMG]).toBeUndefined();
  });

  it("keeps media unlocked permanently once revealed", () => {
    useSpoilers.getState().veilIds([NEW_IMG, NEW_VID]);
    useSpoilers.getState().reveal(NEW_IMG);

    expect(useSpoilers.getState().veiled[NEW_IMG]).toBeUndefined();
    expect(useSpoilers.getState().veiled[NEW_VID]).toBe(true);

    const saved = JSON.parse(localStorage.getItem("lumio-media-spoilers") ?? "{}") as {
      enabled: boolean;
      veiled: string[];
    };
    expect(saved.enabled).toBe(true);
    expect(saved.veiled).toEqual([NEW_VID]);
  });

  it("skips veiling new media when the toggle is disabled", () => {
    useSpoilers.getState().toggleEnabled();
    expect(useSpoilers.getState().enabled).toBe(false);

    const next = chatWith([msg("assistant", [img(NEW_IMG)], [vid(NEW_VID)])]);
    veilNewGeneratedMedia(undefined, next);
    expect(useSpoilers.getState().veiled).toEqual({});
  });
});
