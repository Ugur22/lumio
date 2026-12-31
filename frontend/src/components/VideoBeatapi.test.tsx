// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL, WAN3_MODEL } from "../lib/videos";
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
  await user.click(await screen.findByRole("option", { name: "BeatAPI (videos only)" }));

  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  expect(screen.queryByLabelText("Frankfurt workspace ID")).toBeNull();
  await user.type(screen.getByLabelText("BeatAPI API key"), "stub-beat-key");
  expect(save.disabled).toBe(false);
  await user.click(save);

  const posted = () => fetch.mock.calls.find(([url, init]) => url === "/api/profiles" && init?.method === "POST");
  await waitFor(() => expect(posted()).toBeTruthy());
  expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({
    name: "BeatAPI",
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
  await user.click(within(screen.getByRole("group", { name: "Video provider" })).getByRole("button", { name: "BeatAPI" }));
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
  await user.click(within(screen.getByRole("group", { name: "Video provider" })).getByRole("button", { name: "BeatAPI" }));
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
  reference_seconds: 0,
  note: null,
  max_chars: 5000,
} satisfies ProposedVideo;

it("prices a BeatAPI offer at BeatAPI rates and offers all its models", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch(() => json({ id: "c", messages: [] }));
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);

  for (const name of ["Wan 3.0", "Wan 3.0 Prime", "Seedance 2.6 Flash", "Seedance 2.6", "Seedance 2.5 Flash", "Seedance 2.5"]) {
    expect(screen.getByRole("button", { name })).toBeTruthy();
  }
  expect(screen.queryByLabelText("Price breakdown")).toBeNull();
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

it("offers 45s on HappyWan and describes the chosen model", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch(() => json({ id: "c", messages: [] }));
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[offer]} />);

  expect(screen.getByText(/^Multi-shot stories up to 45s/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "HappyWan Prime" }));
  expect(screen.getByText(/^Faster turnaround up to 45s/)).toBeTruthy();
  expect(screen.queryByText(/^Multi-shot stories/)).toBeNull();

  await user.click(screen.getByRole("button", { name: "45s" }));
  await user.click(screen.getByRole("button", { name: /^Generate/ }));
  await waitFor(() =>
    expect(bodyOf(fetch, `/api/chats/c/videos/${offerId}/generate`)).toMatchObject({ price: 4.7655, model: HAPPYWAN_PRIME_MODEL, duration: 45 }),
  );
});

const showClips = (reference_seconds: number | null, clips = 1) => {
  const source_videos = ["f", "d"].slice(0, clips).map((c) => c.repeat(32));
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[{ ...offer, source_videos, reference_seconds }]} />);
};
const receiptText = () => screen.getByLabelText("Price breakdown").textContent;

it("adds the reference clip to the price, explains it, and follows the choices", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch(() => json({ id: "c", messages: [] }));
  showClips(30);
  expect(receiptText()).toBe("New video 5s × $0.0706$0.35Reference clip 30s × $0.0706$2.12Estimated total$2.47");
  await user.click(screen.getByRole("button", { name: "30s" }));
  expect(receiptText()).toContain("Estimated total$4.24");
  await user.click(screen.getByRole("button", { name: "Generate · about $4.24" }));
  await waitFor(() => expect(bodyOf(fetch, `/api/chats/c/videos/${offerId}/generate`)).toMatchObject({ price: 4.236 }));
});

it("uses the lower Prime rate for reference footage", async () => {
  mockFetch(() => json({}, 404));
  showClips(30, 2);
  await userEvent.click(screen.getByRole("button", { name: "HappyWan Prime" }));
  expect(receiptText()).toContain("2 reference clips 30s × $0.0715");
  expect(screen.getByRole("button", { name: "Generate · about $2.67" })).toBeTruthy();
});

it("never shows a low price when a clip could not be measured", () => {
  mockFetch(() => json({}, 404));
  showClips(null);
  expect(receiptText()).toContain("length unknown");
  expect(screen.getByRole("button", { name: "Generate · price unavailable" })).toBeTruthy();
});

it("adapts the card to what Wan 3.0 accepts on BeatAPI", async () => {
  const user = userEvent.setup();
  const fetch = mockFetch(() => json({ id: "c", messages: [] }));
  const image = "1".repeat(32);
  const cinema = { ...offer, ratio: "21:9", source_image: image, source_images: [image] } satisfies ProposedVideo;
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[cinema]} />);
  expect(screen.queryByRole("radiogroup", { name: "Aspect ratio" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Wan 3.0" }));
  expect(screen.queryByRole("radio", { name: "Cinema 21:9" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: /synchronized audio/ })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Phone 9:16" }));
  await user.click(screen.getByRole("button", { name: /^Generate/ }));
  await waitFor(() =>
    expect(bodyOf(fetch, `/api/chats/c/videos/${offerId}/generate`)).toMatchObject({ price: 0.365, model: WAN3_MODEL, ratio: "9:16" }),
  );
});

it("blocks Wan 3.0 when an offer mixes pictures and clips", async () => {
  mockFetch(() => json({}, 404));
  const mixed = { ...offer, source_images: ["1".repeat(32)], source_videos: ["f".repeat(32)], reference_seconds: 5 } satisfies ProposedVideo;
  renderWithClient(<ReplyBody chatId="c" seq={1} content={`[[vid:${offerId}]]`} proposedVideos={[mixed]} />);
  const button = () => screen.getByRole("button", { name: /^Generate ·/ }) as HTMLButtonElement;
  expect(button().disabled).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Wan 3.0" }));
  expect(button().disabled).toBe(true);
  expect(screen.getByText(/takes pictures or clips, not both/)).toBeTruthy();
});

it("explains Seedance and Wan Prime clip charges", async () => {
  mockFetch(() => json({}, 404));
  showClips(2);
  await userEvent.click(screen.getByRole("button", { name: "Seedance 2.6" }));
  expect(receiptText()).toContain("New video 5s × $0.1179");
  expect(screen.getByText(/a few percent more or less/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Wan 3.0 Prime" }));
  expect(receiptText()).toContain("Reference clip 2s, minimum charge$0.28Estimated total$0.84");
});
