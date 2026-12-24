// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bodyOf, json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { FailedImage } from "../types";
import { chatKey } from "../hooks/useChats";
import { VisualsPanel } from "./VisualsPanel";
import { ReplyBody } from "./ReplyBody";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("seeds missing names once, with blank appearances and no prose from the bible", async () => {
  const user = userEvent.setup();
  const visuals = { style: "ink", cast: { Mira: "blue eyes" }, estimated_spend: 0.06, images_generated: 2 };
  const fetch = mockFetch(() => json(visuals));
  renderWithClient(<VisualsPanel open onClose={() => undefined} chatId="a" error={null} visuals={visuals}
    bible={"# Characters\n- **Mira**: secret\n- José — detective\nLena: captain\n# Setting\nA lighthouse."} />);
  await user.click(await screen.findByText("Seed from bible"));
  expect(screen.getAllByLabelText("Appearance").map((el) => (el as HTMLInputElement).value)).toEqual(["blue eyes", "", ""]);
  await user.click(screen.getByText("Save visuals"));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/a/visuals")).toEqual({ style: "ink", cast: { Mira: "blue eyes", José: "", Lena: "" } }));
});

const failed: FailedImage = {
  id: "a".repeat(32), profile_id: "p", image_provider: "profile", prompt: "original", suggested_prompt: "A safer scene",
  recommended_model: "other", retryable: true, credits_refunded: false, status: 422, detail: "Rejected",
};

function showCard(card = failed) {
  const fetch = mockFetch((url) => {
    if (url.startsWith("/api/profiles")) {
      return json({ active: "p", profiles: [{ id: "p", name: "Test", image_model: url.endsWith("/p") ? "other" : "first" }] });
    }
    return json({ id: "c" });
  });
  const { client } = renderWithClient(
    <ReplyBody content={`Before.\n\n[[img:${card.id}]]\n\nAfter.`} failedImages={[card]} chatId="c" />,
  );
  return { fetch, client };
}

it("asks for the price of a suggestion instead of generating it", async () => {
  const user = userEvent.setup();
  const { fetch, client } = showCard();
  expect(screen.getByText("Suggested prompt: A safer scene")).toBeTruthy();
  expect(screen.getByText("Credits were not refunded.")).toBeTruthy();
  await user.click(screen.getByText("Retry with suggestion"));
  await waitFor(() => expect(client.getQueryData(chatKey("c"))).toEqual({ id: "c" }));
  expect(fetch).toHaveBeenCalledWith(`/api/chats/c/images/${failed.id}/retry?propose=true`, expect.objectContaining({ method: "POST" }));
});

it("only changes the saved image model after confirmation", async () => {
  const user = userEvent.setup();
  const { fetch } = showCard();
  await user.click(await screen.findByText("Switch model to other"));
  expect(bodyOf(fetch, "/api/profiles/p")).toBeUndefined();
  await user.click(await screen.findByText("Switch model"));
  expect(await screen.findByText("Image model changed to other.")).toBeTruthy();
  expect(bodyOf(fetch, "/api/profiles/p")).toEqual({ image_model: "other" });
});

it("links out-of-credit cards to the API settings", () => {
  showCard({ ...failed, status: 402, recommended_model: null, suggested_prompt: null });
  expect(screen.getByRole("link", { name: "Manage credits" }).getAttribute("href")).toBe("https://venice.ai/settings/api");
  expect(screen.queryByText("Retry with suggestion")).toBeNull();
});
