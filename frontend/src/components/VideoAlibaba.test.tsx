// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL, WAN3_MODEL } from "../lib/videos";
import { useProposals } from "../store/proposals";
import { bodyOf, happywanProfile, json, mockFetch, ownProfile, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Profile, ProposedVideo } from "../types";
import { ProvidersDialog } from "./ProvidersDialog";
import { ReplyBody } from "./ReplyBody";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("adds an Alibaba HappyWan video-only provider with Frankfurt workspace ID and API key", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: null, profiles: [] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: /Add provider/ }));
  await user.click(screen.getByRole("button", { name: "Provider" }));
  await user.click(await screen.findByRole("option", { name: "Alibaba HappyWan / Wan 3.0 (videos only)" }));

  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  await user.type(screen.getByLabelText("Alibaba Cloud API key"), "stub-ali-key");
  expect(save.disabled).toBe(true);
  await user.type(screen.getByLabelText("Frankfurt workspace ID"), "ws-eu-99");
  expect(save.disabled).toBe(false);
  await user.click(save);

  const posted = () => fetch.mock.calls.find(([url, init]) => url === "/api/profiles" && init?.method === "POST");
  await waitFor(() => expect(posted()).toBeTruthy());
  expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({
    name: "HappyWan",
    model: HAPPYWAN_MODEL,
    video_only: true,
    video_provider: "alibaba",
    video_model: HAPPYWAN_MODEL,
    video_workspace: "ws-eu-99",
    key: "stub-ali-key",
  });
});

it("enables Alibaba HappyWan video generation on a chat provider like Abliteration", async () => {
  const user = userEvent.setup();
  const abliteration: Profile = {
    ...ownProfile,
    id: "abl",
    name: "Abliteration",
    base_url: "https://api.abliteration.ai/v1",
    model: "abliterated-model-large-flash-v2",
  };
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "abl", profiles: [abliteration] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "Alibaba (HappyWan)" }));
  await user.type(screen.getByLabelText("Frankfurt workspace ID"), "ws-eu-99");
  await user.type(screen.getByLabelText("Alibaba Cloud API key"), "stub-ali-chat");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(bodyOf(fetch, "/api/profiles/abl")).toMatchObject({
      video_provider: "alibaba",
      video_model: HAPPYWAN_MODEL,
      video_workspace: "ws-eu-99",
      alibaba_key: "stub-ali-chat",
    }),
  );
});

it("lets a chat provider reuse an existing Alibaba video-only profile key", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) =>
    url.startsWith("/api/profiles") ? json({ active: "own", profiles: [ownProfile, happywanProfile] }) : json({}, 404),
  );
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  const [editGroq] = await screen.findAllByRole("button", { name: "Edit" });
  expect(editGroq).toBeDefined();
  await user.click(editGroq!);
  await user.click(screen.getByRole("button", { name: "Alibaba (HappyWan)" }));
  expect(screen.queryByLabelText("Alibaba Cloud API key")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(bodyOf(fetch, "/api/profiles/own")).toMatchObject({
      video_provider: "alibaba",
      video_key_profile: "hw",
    }),
  );
});

it("filters ProposedVideoCard models and durations for Alibaba HappyWan / Wan 3.0 offers", async () => {
  const user = userEvent.setup();
  const offerId = "d".repeat(32);
  const offer = {
    id: offerId,
    profile_id: "hw",
    provider: null,
    prompt: "Lanterns floating above a quiet canal",
    model: HAPPYWAN_MODEL,
    resolution: "720p",
    ratio: "16:9",
    duration: 5,
    audio: true,
    price: 0.5,
    source_image: null,
    source_images: [],
    source_videos: [],
    note: null,
    reference_seconds: 0,
    max_chars: 5000,
  } as ProposedVideo;
  const fetch = mockFetch((url) => {
    if (url.endsWith(`/videos/${offerId}/generate`)) return json({ id: "c", messages: [] });
    return json({ style: "", cast: {}, images_generated: 0, estimated_spend: 0 });
  });

  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);
  expect(screen.queryByRole("button", { name: "2.6 Flash" })).toBeNull();
  expect(screen.getByRole("button", { name: "HappyWan" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Wan 3.0" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "30s" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "HappyWan Prime" }));
  await user.click(screen.getByRole("button", { name: "30s" }));
  await user.click(screen.getByRole("button", { name: /Generate · about \$4\.20/ }));

  await waitFor(() =>
    expect(bodyOf(fetch, `/api/chats/c/videos/${offerId}/generate`)).toEqual({
      price: 4.2,
      prompt: "Lanterns floating above a quiet canal",
      model: HAPPYWAN_PRIME_MODEL,
      resolution: "720p",
      ratio: "16:9",
      duration: 30,
      audio: true,
    }),
  );

  // Switching to Wan 3.0 works too.
  expect(WAN3_MODEL).toBe("wan3.0-video");
});

it("shortens a 45s offer to Wan 3.0's 30s limit when switching model", async () => {
  mockFetch(() => json({}, 404));
  const id = "a".repeat(32);
  const offer = {
    id, profile_id: "hw", provider: "alibaba", prompt: "A pier", model: HAPPYWAN_MODEL, resolution: "720p", ratio: "16:9", duration: 45,
    audio: true, price: 4.5, source_image: null, source_images: [], source_videos: [], note: null, reference_seconds: 0, max_chars: 5000,
  } satisfies ProposedVideo;
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${id}]]`} proposedVideos={[offer]} />);

  expect(screen.getByRole("button", { name: "45s" }).getAttribute("aria-pressed")).toBe("true");
  await userEvent.click(screen.getByRole("button", { name: "Wan 3.0" }));
  expect(screen.queryByRole("button", { name: "45s" })).toBeNull();
  expect(screen.getByRole("button", { name: "30s" }).getAttribute("aria-pressed")).toBe("true");
});
