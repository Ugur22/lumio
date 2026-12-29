// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { chatKey, chatsKey } from "../hooks/useChats";
import { json, mockFetch, renderWithClient } from "../test/helpers";
import { MediaTotals } from "./MediaTotals";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("shows both totals", async () => {
  mockFetch(() => json({ images: 1280, videos: 1 }));
  renderWithClient(<MediaTotals />);
  expect(await screen.findByText("1,280 photos · 1 video")).toBeTruthy();
});

it("leaves out a kind that has none, and shows nothing when there is no media", async () => {
  mockFetch(() => json({ images: 0, videos: 2 }));
  renderWithClient(<MediaTotals />);
  expect(await screen.findByText("2 videos")).toBeTruthy();
  cleanup();

  const fetched = mockFetch(() => json({ images: 0, videos: 0 }));
  const { container } = renderWithClient(<MediaTotals />);
  await waitFor(() => expect(fetched).toHaveBeenCalled());
  expect(container.textContent).toBe("");
});

it("refreshes when a chat gains a picture and when the chat list changes", async () => {
  let images = 1;
  mockFetch(() => json({ images, videos: 0 }));
  const { client } = renderWithClient(<MediaTotals />);
  await screen.findByText("1 photo");

  images = 2;
  act(() => void client.setQueryData(chatKey("c1"), { id: "c1" }));
  expect(await screen.findByText("2 photos")).toBeTruthy();

  images = 1;
  act(() => void client.setQueryData(chatsKey, []));
  expect(await screen.findByText("1 photo")).toBeTruthy();
});
