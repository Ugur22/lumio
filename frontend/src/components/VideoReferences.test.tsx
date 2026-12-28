// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SEEDANCE_FLASH_MODEL } from "../lib/videos";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, renderWithClient, seedanceProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { ProposedVideo } from "../types";
import { ReplyBody } from "./ReplyBody";
import { Turn } from "./Turn";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makeOffer(id: string, sourceVideos: string[], sourceImages: string[] = []): ProposedVideo {
  return {
    id,
    profile_id: "v",
    provider: null,
    prompt: "Camera tracks the dancer from @Video1 under neon rain",
    model: SEEDANCE_FLASH_MODEL,
    resolution: "720p",
    ratio: "16:9",
    duration: 5,
    audio: true,
    price: 0.45,
    source_image: sourceImages[0] ?? null,
    source_images: sourceImages,
    source_videos: sourceVideos,
    note: null,
    reference_seconds: 0,
    max_chars: 5000,
  };
}

it("shows single reference clip heading and player on ProposedVideoCard", () => {
  const offerId = "a".repeat(32);
  const refId = "1".repeat(32);
  const offer = makeOffer(offerId, [refId]);

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);
  expect(screen.getByText("Video from reference clip ready to generate")).toBeTruthy();
  const video = screen.getByLabelText("Reference video") as HTMLVideoElement;
  expect(video.tagName).toBe("VIDEO");
  expect(video.getAttribute("src")).toBe(`/api/chats/c/videos/${refId}`);
});

it("shows multi-clip heading and numbered reference players on ProposedVideoCard", () => {
  const offerId = "b".repeat(32);
  const ref1 = "1".repeat(32);
  const ref2 = "2".repeat(32);
  const offer = makeOffer(offerId, [ref1, ref2]);

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);
  expect(screen.getByText("Video from 2 reference clips ready to generate")).toBeTruthy();
  const v1 = screen.getByLabelText("Reference video 1") as HTMLVideoElement;
  const v2 = screen.getByLabelText("Reference video 2") as HTMLVideoElement;
  expect(v1.getAttribute("src")).toBe(`/api/chats/c/videos/${ref1}`);
  expect(v2.getAttribute("src")).toBe(`/api/chats/c/videos/${ref2}`);
});

it("shows both image and video reference previews and keeps aspect ratio on Omni reference cards", () => {
  const offerId = "c".repeat(32);
  const img1 = "7".repeat(32);
  const img2 = "8".repeat(32);
  const vid1 = "9".repeat(32);
  const offer = makeOffer(offerId, [vid1], [img1, img2]);

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);
  expect(screen.getByText("Video from references ready to generate")).toBeTruthy();
  expect(screen.getByAltText("Reference picture 1").getAttribute("src")).toBe(`/api/chats/c/images/${img1}`);
  expect(screen.getByAltText("Reference picture 2").getAttribute("src")).toBe(`/api/chats/c/images/${img2}`);
  expect(screen.getByLabelText("Reference video").getAttribute("src")).toBe(`/api/chats/c/videos/${vid1}`);
  expect(screen.getByText("Aspect ratio")).toBeTruthy();
});

it("renders attached user video clips above the user bubble in Turn", () => {
  const clipUrl = `/api/chats/c/videos/${"3".repeat(32)}`;
  renderWithClient(
    <Turn
      question="Use the motion from this clip"
      videos={[clipUrl]}
      reply={{ kind: "text", content: "On it.", chatId: "c", seq: 1 }}
    />,
  );
  const video = screen.getByLabelText("Attached video 1") as HTMLVideoElement;
  const bubble = screen.getByText("Use the motion from this clip");
  expect(video.tagName).toBe("VIDEO");
  expect(video.getAttribute("src")).toBe(clipUrl);
  expect(video.compareDocumentPosition(bubble) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("preserves source_videos when clicking Edit and redo on a generated video", async () => {
  const user = userEvent.setup();
  const vidId = "4".repeat(32);
  const ref1 = "5".repeat(32);
  const ref2 = "6".repeat(32);
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "v", profiles: [seedanceProfile] });
    if (url === "/api/chats/c") return json({ id: "c", profile_id: "v", messages: [] });
    if (url === "/api/chats/c/videos/propose") return json({ id: "c", profile_id: "v", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });

  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[vid:${vidId}]]`}
      videos={[
        {
          id: vidId,
          url: `/api/chats/c/videos/${vidId}`,
          prompt: "Blend motion from @Video1 with style from @Video2",
          model: SEEDANCE_FLASH_MODEL,
          resolution: "720p",
          ratio: "16:9",
          duration: 5,
          audio: true,
          sourceVideos: [ref1, ref2],
        },
      ]}
    />,
  );

  await user.click(await screen.findByRole("button", { name: "Edit and redo" }));
  await waitFor(() =>
    expect(bodyOf(fetch, "/api/chats/c/videos/propose")).toEqual({
      seq: 1,
      prompt: "Blend motion from @Video1 with style from @Video2",
      source_videos: [ref1, ref2],
    }),
  );
});
