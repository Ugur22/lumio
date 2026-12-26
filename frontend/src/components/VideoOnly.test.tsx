// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL } from "../lib/videos";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, renderWithClient, seedanceProfile, seedreamProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Chat, ProposedVideo } from "../types";
import { Composer } from "./Composer";
import { ProvidersDialog } from "./ProvidersDialog";
import { ProviderSwitcher } from "./ProviderSwitcher";
import { ReplyBody } from "./ReplyBody";
import { SummaryTab } from "./SummaryTab";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function serve(profiles: unknown[] = [seedanceProfile]) {
  return mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "v", profiles });
    return url.startsWith("/api/chats/") ? json({ id: "c", profile_id: null, messages: [] }) : json({}, 404);
  });
}

it("adds a Seedance 2.6 video-only provider with key and video defaults", async () => {
  const user = userEvent.setup();
  const fetch = serve([]);
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: /Add provider/ }));
  await user.click(screen.getByRole("button", { name: "Provider" }));
  await user.click(await screen.findByRole("option", { name: "Seedance 2.6 (videos only)" }));
  for (const gone of ["Base URL", "Context window (tokens, optional)", "Can read images"]) expect(screen.queryByLabelText(gone)).toBeNull();
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  await user.type(screen.getByLabelText("ModelArk API key"), "stub-ark-video");
  await user.click(save);
  const posted = () => fetch.mock.calls.find(([url, init]) => url === "/api/profiles" && init?.method === "POST");
  await waitFor(() => expect(posted()).toBeTruthy());
  expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({
    name: "Seedance 2.6",
    model: SEEDANCE_FLASH_MODEL,
    video_only: true,
    video_model: SEEDANCE_FLASH_MODEL,
    video_resolution: "720p",
    video_ratio: "16:9",
    video_duration: 5,
    video_audio: true,
    image_confirm: true,
    key: "stub-ark-video",
  });
});

it("lets a Seedance provider reuse an existing Seedream ModelArk key", async () => {
  const user = userEvent.setup();
  const fetch = serve([seedreamProfile]);
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: /Add provider/ }));
  await user.click(screen.getByRole("button", { name: "Provider" }));
  await user.click(await screen.findByRole("option", { name: "Seedance 2.6 (videos only)" }));
  await user.click(screen.getByRole("button", { name: "ModelArk key" }));
  await user.click(await screen.findByRole("option", { name: "Use the key of Seedream 5.5" }));
  expect(screen.queryByLabelText("ModelArk API key")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save" }));
  const posted = () => fetch.mock.calls.find(([url, init]) => url === "/api/profiles" && init?.method === "POST");
  await waitFor(() => expect(posted()).toBeTruthy());
  expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({ video_only: true, video_key_profile: "s" });
});

it("hides chat tools and shows video placeholder in Composer, ProviderSwitcher and SummaryTab", async () => {
  serve();
  const onSend = vi.fn();
  const chat = { id: "c", profile_id: null, summary: "", summary_upto: 0, messages: [] } as unknown as Chat;
  renderWithClient(
    <>
      <ProviderSwitcher chatId={null} pendingModel={null} onPendingModel={() => undefined} onManage={() => undefined} />
      <Composer disabled={false} vision={false} videoOnly providerName="Seedance 2.6" onSend={onSend} onStop={() => undefined} />
      <SummaryTab chat={chat} draft={{ text: "", upto: 0, proposed: false }} onChange={() => undefined} />
    </>,
  );
  expect(await screen.findByText("Videos only")).toBeTruthy();
  expect(screen.getByText(/only makes videos, so it can't write a summary/)).toBeTruthy();
  for (const tool of ["Search the web", "Illustrate the reply", "Attach images"]) expect(screen.queryByRole("button", { name: tool })).toBeNull();
  const box = screen.getByPlaceholderText("Describe the video you want…");
  fireEvent.change(box, { target: { value: "a lantern in fog" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("a lantern in fog", [], false, false);
});

it("updates price and parameters on ProposedVideoCard and posts to generate endpoint", async () => {
  const user = userEvent.setup();
  const offerId = "a".repeat(32);
  const offer: ProposedVideo = {
    id: offerId,
    profile_id: "v",
    prompt: "Mist drifting over a harbor",
    model: SEEDANCE_FLASH_MODEL,
    resolution: "480p",
    ratio: "16:9",
    duration: 5,
    audio: true,
    price: 0.2,
    source_image: null,
    note: null,
    max_chars: 5000,
  };
  const fetch = mockFetch((url) => {
    if (url.endsWith(`/videos/${offerId}/generate`)) return json({ id: "c", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);
  expect(screen.getByRole("button", { name: /Generate · about \$0\.20/ })).toBeTruthy();

  // Switching to 2.6 Pro drops 480p and upgrades to 720p ($1.22 for 5s).
  await user.click(screen.getByRole("button", { name: "2.6 Pro" }));
  expect(screen.queryByRole("button", { name: "480p" })).toBeNull();
  expect(screen.getByRole("button", { name: /Generate · about \$1\.22/ })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "10s" }));
  await user.click(screen.getByRole("checkbox", { name: "Generate synchronized audio" }));
  await user.click(screen.getByRole("button", { name: /Generate · about \$2\.44/ }));

  await waitFor(() =>
    expect(bodyOf(fetch, `/api/chats/c/videos/${offerId}/generate`)).toEqual({
      price: 2.44,
      prompt: "Mist drifting over a harbor",
      model: SEEDANCE_PRO_MODEL,
      resolution: "720p",
      ratio: "16:9",
      duration: 10,
      audio: false,
    }),
  );
});

it("renders generated video with metadata, download link, and redo action", async () => {
  const user = userEvent.setup();
  const vid = "b".repeat(32);
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "v", profiles: [seedanceProfile] });
    if (url === "/api/chats/c") return json({ id: "c", profile_id: "v", messages: [] });
    if (url === "/api/chats/c/videos/propose") return json({ id: "c", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });
  renderWithClient(
    <ReplyBody
      chatId="c"
      seq={1}
      content={`[[vid:${vid}]]`}
      videos={[{ id: vid, url: `/api/chats/c/videos/${vid}`, prompt: "Lantern glow", model: SEEDANCE_FLASH_MODEL, resolution: "720p", ratio: "16:9", duration: 5, audio: true }]}
    />,
  );
  const player = screen.getByLabelText("Video 1") as HTMLVideoElement;
  expect(player.getAttribute("src")).toBe(`/api/chats/c/videos/${vid}`);
  expect(screen.getByText(/Seedance 2\.6 Flash · 720p · 16:9 · 5s · Audio/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Download MP4" }).getAttribute("href")).toBe(`/api/chats/c/videos/${vid}`);
  await user.click(await screen.findByRole("button", { name: "Edit and redo" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/videos/propose")).toEqual({ seq: 1, prompt: "Lantern glow" }));
});
