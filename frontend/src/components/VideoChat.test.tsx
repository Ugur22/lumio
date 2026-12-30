// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MODELARK_MODEL } from "../lib/providers";
import { SEEDANCE_FLASH_MODEL } from "../lib/videos";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, ownProfile, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Profile, ProposedVideo } from "../types";
import { Composer } from "./Composer";
import { ProvidersDialog } from "./ProvidersDialog";
import { ReplyBody } from "./ReplyBody";
import { Turn } from "./Turn";

const abliterationWithArk: Profile = {
  ...ownProfile,
  id: "abl",
  name: "Abliteration",
  base_url: "https://api.abliteration.ai/v1",
  model: "abliterated-model-large-flash-v2",
  image_provider: "modelark",
  image_model: MODELARK_MODEL,
  image_size: "1536x1536",
  modelark_configured: true,
};

const abliterationWithVideo: Profile = {
  ...abliterationWithArk,
  video_provider: "modelark",
  video_model: SEEDANCE_FLASH_MODEL,
};

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("enables ModelArk Seedance video generation on a chat provider reusing its Illustrations key", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "abl", profiles: [abliterationWithArk] });
    return json({}, 404);
  });
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "ModelArk (Seedance)" }));
  expect(screen.getByText(/Uses your ModelArk API key from Illustrations/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(bodyOf(fetch, "/api/profiles/abl")).toMatchObject({
      video_provider: "modelark",
      video_model: SEEDANCE_FLASH_MODEL,
      video_resolution: "720p",
      video_ratio: "16:9",
      video_duration: 5,
      video_audio: true,
    }),
  );
});

it("toggles Video on in the Composer and sends video=true", async () => {
  const user = userEvent.setup();
  const onSend = vi.fn();
  renderWithClient(
    <Composer
      disabled={false}
      vision={false}
      canIllustrate
      canVideo
      providerName="Abliteration"
      onSend={onSend}
      onStop={() => undefined}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Add to message" }));
  await user.click(screen.getByRole("button", { name: "Create videos from replies" }));
  expect(screen.getByRole("button", { name: "Turn off video" })).toBeTruthy();
  const box = screen.getByPlaceholderText("Write a message…");
  fireEvent.change(box, { target: { value: "make a video of the harbor" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("make a video of the harbor", [], false, false, true);
});

it("offers Video this scene on a reply and Animate on a generated image", async () => {
  const user = userEvent.setup();
  const imgId = "a".repeat(32);
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "abl", profiles: [abliterationWithVideo] });
    if (url === "/api/chats/c") return json({ id: "c", profile_id: "abl", messages: [] });
    if (url === "/api/chats/c/videos/propose") return json({ id: "c", profile_id: "abl", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });
  renderWithClient(
    <Turn
      question="draw a lighthouse"
      reply={{
        kind: "text",
        content: `Here is the scene.\n\n[[img:${imgId}]]`,
        chatId: "c",
        seq: 1,
        illustrations: [{ id: imgId, url: `/api/chats/c/images/${imgId}`, prompt: "A lighthouse in mist" }],
      }}
    />,
  );
  const videoScene = await screen.findByRole("button", { name: "Video this scene" });
  await user.click(videoScene);
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/videos/propose")).toEqual({ seq: 1 }));

  fetch.mockClear();
  await user.click(screen.getByRole("button", { name: "Animate" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/videos/propose")).toEqual({ seq: 1, source_image: imgId }));
});

it("shows image preview and animation heading on ProposedVideoCard when source_image is set", () => {
  const offerId = "b".repeat(32);
  const imgId = "c".repeat(32);
  const offer: ProposedVideo = {
    id: offerId,
    profile_id: "abl",
    provider: null,
    prompt: "Waves crash slowly around the lighthouse",
    model: SEEDANCE_FLASH_MODEL,
    resolution: "720p",
    ratio: "16:9",
    duration: 5,
    audio: true,
    price: 0.45,
    source_image: imgId,
    source_images: [imgId],
    source_videos: [],
    note: null,
    reference_seconds: 0,
    max_chars: 5000,
  };
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);
  expect(screen.getByText("Image animation ready to generate")).toBeTruthy();
  expect(screen.queryByRole("radiogroup", { name: "Aspect ratio" })).toBeNull();
  expect(screen.getByText(/Matches image/)).toBeTruthy();
  const img = screen.getByRole("img");
  expect(img.getAttribute("src")).toBe(`/api/chats/c/images/${imgId}`);
});

it("offers Animate directly on user-uploaded photos in a completed turn", async () => {
  const user = userEvent.setup();
  const upId = "d".repeat(32);
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "abl", profiles: [abliterationWithVideo] });
    if (url === "/api/chats/c") return json({ id: "c", profile_id: "abl", messages: [] });
    if (url === "/api/chats/c/videos/propose") return json({ id: "c", profile_id: "abl", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });
  renderWithClient(
    <Turn
      question="animate this"
      images={[`/api/chats/c/images/${upId}`]}
      reply={{ kind: "text", content: "Looks great.", chatId: "c", seq: 1 }}
    />,
  );
  await user.click(await screen.findByRole("button", { name: "Animate" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/videos/propose")).toEqual({ seq: 1, source_image: upId }));
});

it("keeps a chat profile's saved chat API key badge visible when borrowing a Seedance video key", async () => {
  const user = userEvent.setup();
  const borrowing: Profile = { ...ownProfile, id: "c1", name: "Abliteration", video_provider: "modelark", video_model: SEEDANCE_FLASH_MODEL, video_key_profile: "v", modelark_configured: true };
  mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "c1", profiles: [borrowing] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  expect(screen.getByText(/Key in keychain ending in wxyz/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
});
