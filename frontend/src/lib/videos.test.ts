import { describe, expect, it } from "vitest";
import { copyText, splitReply } from "./illustrations";
import {
  HAPPYWAN_MODEL,
  HAPPYWAN_PRIME_MODEL,
  SEEDANCE_25_FLASH_MODEL,
  SEEDANCE_25_MODEL,
  SEEDANCE_FLASH_MODEL,
  SEEDANCE_PRO_MODEL,
  WAN3_MODEL,
  WAN3_PRIME_MODEL,
  videoAspectOf,
  videoModelName,
  videoModelsFor,
  videoPrice,
  videoProviderOf,
} from "./videos";

describe("video helpers", () => {
  it("calculates prices matching backend rates", () => {
    expect(videoPrice(SEEDANCE_FLASH_MODEL, "480p", 5)).toBe(0.2);
    expect(videoPrice(SEEDANCE_FLASH_MODEL, "720p", 5)).toBe(0.45);
    expect(videoPrice(SEEDANCE_FLASH_MODEL, "1080p", 10)).toBe(2);
    expect(videoPrice(SEEDANCE_PRO_MODEL, "720p", 5)).toBe(1.22);
    expect(videoPrice(SEEDANCE_PRO_MODEL, "1080p", 5)).toBe(3.01);
    expect(videoPrice(SEEDANCE_PRO_MODEL, "480p", 5)).toBeNull();
    expect(videoPrice(SEEDANCE_25_MODEL, "720p", 5)).toBe(1.155);
    expect(videoPrice(SEEDANCE_25_FLASH_MODEL, "720p", 5)).toBe(0.76);
    expect(videoPrice(SEEDANCE_25_FLASH_MODEL, "1080p", 5)).toBeNull();
    expect(videoPrice(HAPPYWAN_MODEL, "720p", 5)).toBe(0.5);
    expect(videoPrice(HAPPYWAN_PRIME_MODEL, "720p", 45)).toBe(6.3);
    expect(videoPrice(WAN3_MODEL, "1080p", 10)).toBe(2);
    expect(videoPrice(WAN3_MODEL, "720p", 45)).toBeNull();
    expect(videoPrice(WAN3_PRIME_MODEL, "480p", 10)).toBe(0.68);
  });

  it("formats model names, providers, and aspect ratios", () => {
    expect(videoModelName(SEEDANCE_FLASH_MODEL)).toBe("Seedance 2.6 Flash");
    expect(videoModelName(SEEDANCE_PRO_MODEL)).toBe("Seedance 2.6");
    expect(videoModelName(SEEDANCE_25_FLASH_MODEL)).toBe("Seedance 2.5 Flash");
    expect(videoModelName(SEEDANCE_25_MODEL)).toBe("Seedance 2.5");
    expect(videoModelName(HAPPYWAN_MODEL)).toBe("HappyWan");
    expect(videoModelName(HAPPYWAN_PRIME_MODEL)).toBe("HappyWan Prime");
    expect(videoModelName(WAN3_MODEL)).toBe("Wan 3.0");
    expect(videoModelName(WAN3_PRIME_MODEL)).toBe("Wan 3.0 Prime");
    expect(videoProviderOf(HAPPYWAN_MODEL)).toBe("alibaba");
    expect(videoProviderOf(WAN3_MODEL)).toBe("alibaba");
    expect(videoModelsFor("alibaba").map((m) => m.value)).toEqual([HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL, WAN3_MODEL, WAN3_PRIME_MODEL]);
    expect(videoAspectOf("16:9")).toBe("16 / 9");
    expect(videoAspectOf("9:16")).toBe("9 / 16");
    expect(videoAspectOf("bad")).toBe("16 / 9");
  });

  it("splits video markers and strips them from copied text", () => {
    const vid = "a".repeat(32);
    const pid = "b".repeat(32);
    const fid = "c".repeat(32);
    const content = `Intro\n\n[[vid:${vid}]]\n\n[[vid:${pid}]]\n\n[[vid:${fid}]]`;
    const segments = splitReply(
      content,
      [],
      false,
      true,
      [],
      [],
      null,
      [{ id: vid, url: `/api/chats/x/videos/${vid}`, prompt: "harbor" }],
      [{ id: fid, profile_id: "v", prompt: "blocked", status: 502, detail: "no" }],
      [{ id: pid, profile_id: "v", prompt: "sunset", model: SEEDANCE_FLASH_MODEL, resolution: "720p", ratio: "16:9", duration: 5, audio: true, price: 0.45, source_image: null, source_images: [], source_videos: [], note: null, max_chars: 5000 }],
    );
    expect(segments.map((s) => s.kind)).toEqual(["text", "video", "proposed_video", "failed_video"]);
    expect(copyText(content)).toBe("Intro");
  });
});
