// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL } from "../lib/videos";
import { useProposals } from "../store/proposals";
import { beatapiProfile, bodyOf, json, mockFetch, ownProfile, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { ProposedVideo } from "../types";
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

it("adds a BeatAPI video-only provider with only an API key", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: null, profiles: [] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: /Add provider/ }));
  await user.click(screen.getByRole("button", { name: "Provider" }));
  await user.click(await screen.findByRole("option", { name: "BeatAPI HappyWan (videos only)" }));

  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(screen.queryByLabelText("Frankfurt workspace ID")).toBeNull();
  await user.type(screen.getByLabelText("BeatAPI API key"), "stub-beat-key");
  expect(save.disabled).toBe(false);
  await user.click(save);

  const posted = () => fetch.mock.calls.find(([url, init]) => url === "/api/profiles" && init?.method === "POST");
  await waitFor(() => expect(posted()).toBeTruthy());
  expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({
    name: "BeatAPI HappyWan",
    base_url: "https://api.beatapi.io",
    model: HAPPYWAN_MODEL,
    video_only: true,
    video_provider: "beatapi",
    video_model: HAPPYWAN_MODEL,
    video_workspace: "",
    key: "stub-beat-key",
  });
});

it("enables BeatAPI video generation on a chat provider with its own key", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "own", profiles: [ownProfile] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "BeatAPI (HappyWan)" }));
  expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
  await user.type(screen.getByLabelText("BeatAPI API key"), "stub-beat-chat");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(bodyOf(fetch, "/api/profiles/own")).toMatchObject({
      video_provider: "beatapi",
      video_model: HAPPYWAN_MODEL,
      video_key_profile: "",
      beatapi_key: "stub-beat-chat",
    }),
  );
});

it("lets a chat provider reuse an existing BeatAPI video-only profile key", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch((url) =>
    url.startsWith("/api/profiles") ? json({ active: "own", profiles: [ownProfile, beatapiProfile] }) : json({}, 404),
  );
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  const [editOwn] = await screen.findAllByRole("button", { name: "Edit" });
  await user.click(editOwn!);
  await user.click(screen.getByRole("button", { name: "BeatAPI (HappyWan)" }));
  expect(screen.queryByLabelText("BeatAPI API key")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await waitFor(() =>
    expect(bodyOf(fetch, "/api/profiles/own")).toMatchObject({ video_provider: "beatapi", video_key_profile: "ba" }),
  );
});

const offerId = "e".repeat(32);
const offer = {
  id: offerId,
  profile_id: "ba",
  provider: "beatapi",
  prompt: "Lanterns floating above a quiet canal",
  model: HAPPYWAN_MODEL,
  resolution: "720p",
  ratio: "16:9",
  duration: 5,
  audio: true,
  price: 0.353,
  source_image: null,
  source_images: [],
  source_videos: [],
  note: null,
  max_chars: 5000,
} satisfies ProposedVideo;

it("prices a BeatAPI offer at BeatAPI rates and offers only its models", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch(() => json({ id: "c", messages: [] }));
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);

  expect(screen.queryByRole("button", { name: "Wan 3.0" })).toBeNull();
  expect(screen.queryByText(/reference footage/)).toBeNull();
  await user.click(screen.getByRole("button", { name: "HappyWan Prime" }));
  await user.click(screen.getByRole("button", { name: "30s" }));
  await user.click(screen.getByRole("button", { name: /^Generate/ }));

  await waitFor(() =>
    expect(bodyOf(fetch, `/api/chats/c/videos/${offerId}/generate`)).toMatchObject({
      price: 3.177,
      model: HAPPYWAN_PRIME_MODEL,
      duration: 30,
    }),
  );
});

it("says reference footage is billed on top of the shown BeatAPI price", () => {
  mockFetch(() => json({}, 404));
  renderWithClient(
    <ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[{ ...offer, source_videos: ["f".repeat(32)] }]} />,
  );
  expect(screen.getByText(/bills the reference footage per second/)).toBeTruthy();
});
