// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, renderWithClient } from "../test/helpers";
import type { ProposedImage } from "../types";
import { Turn, type Reply } from "./Turn";

beforeEach(() => useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, busy: {} }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const id = "a".repeat(32);
const offer: ProposedImage = {
  id, profile_id: "p", image_provider: "modelark", prompt: "a lighthouse", model: "dola-seedream-5-5-261028", size: "1024x1024",
  price: 0.02, suggested: false, reference_fee: null, edit_of: null, edit_sources: [], character_ids: [], character_names: [], character_ref_count: 0, scene: true, note: "This is your own message.", max_chars: 5000, sizes: [],
};

function show(reply: Partial<Extract<Reply, { kind: "text" }>>, scene = () => json({ id: "c", profile_id: null }), imageModel: string | null = "m") {
  const fetch = mockFetch((url) => {
    if (url === "/api/profiles") return json({ active: "p", profiles: [{ id: "p", name: "P", image_model: imageModel, managed: false }] });
    return url === "/api/chats/c/scene" ? scene() : json({ id: "c", profile_id: null });
  });
  renderWithClient(<Turn question="q" reply={{ kind: "text", content: "I can't assist with that.", chatId: "c", seq: 3, ...reply }} />);
  return fetch;
}

it("asks for a picture of exactly this reply", async () => {
  const fetch = show({});
  await userEvent.click(await screen.findByRole("button", { name: "Picture this scene" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({ seq: 3 }));
});

it("shows why a description could not be written", async () => {
  show({}, () => json({ detail: "Venice could not write the description: 402" }, 502));
  await userEvent.click(await screen.findByRole("button", { name: "Picture this scene" }));
  expect((await screen.findByRole("alert")).textContent).toContain("402");
  expect(screen.getByRole("button", { name: "Picture this scene" })).toBeTruthy();
});

it("is not offered without an image model", async () => {
  const fetch = show({}, undefined, null);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/profiles", expect.anything()));
  expect(screen.queryByRole("button", { name: "Picture this scene" })).toBeNull();
});

it("generates the description as edited on the card", async () => {
  const fetch = show({ content: `Text.\n\n[[img:${id}]]`, proposedImages: [offer] });
  expect(screen.getByText("This is your own message.")).toBeTruthy();
  const box = screen.getByRole("textbox", { name: "Picture description" });
  await userEvent.type(box, " at night");
  await userEvent.click(screen.getByRole("button", { name: "Generate · about $0.02" }));
  await waitFor(() => expect(bodyOf(fetch, `/api/chats/c/images/${id}/generate`)).toEqual({ price: 0.02, prompt: "a lighthouse at night" }));
});

it("opens a new card with the same description to redo a picture", async () => {
  const fetch = show({ content: `[[img:${id}]]`, illustrations: [{ id, url: "/x", prompt: "a lighthouse" }] });
  await userEvent.click(await screen.findByRole("button", { name: "Edit and redo" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({ seq: 3, prompt: "a lighthouse" }));
});

it("does not offer a redo the provider cannot do", async () => {
  const fetch = show({ content: `[[img:${id}]]`, illustrations: [{ id, url: "/x", prompt: "a lighthouse" }] }, undefined, null);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/profiles", expect.anything()));
  expect(screen.queryByRole("button", { name: "Edit and redo" })).toBeNull();
});
