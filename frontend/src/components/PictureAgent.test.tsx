// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MODELARK_MODEL } from "../lib/providers";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, modelsRefreshed, ownProfile, renderWithClient, seedreamProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { ProposedImage } from "../types";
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

const grok = { ...ownProfile, id: "g", name: "Grok", base_url: "https://api.x.ai/v1", model: "grok" };

function openGrok(profile: object = grok, others: object[] = [seedreamProfile]) {
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "g", models: [], profiles: [profile, ...others] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  return fetch;
}
const editFirst = async () => {
  await userEvent.click((await screen.findAllByRole("button", { name: "Edit" }))[0] as HTMLElement);
  await modelsRefreshed();
};
const save = () => screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;

it("lets a chat provider use the Seedream key that is already saved", async () => {
  const fetch = openGrok();
  await editFirst();
  await userEvent.click(screen.getByRole("button", { name: "ModelArk" }));
  expect(screen.getByRole("button", { name: "ModelArk key" }).textContent).toContain("Use the key of Seedream 5.5");
  expect(screen.queryByLabelText("ModelArk API key")).toBeNull();
  await userEvent.click(screen.getByText("Illustrations"));
  await userEvent.click(screen.getByRole("checkbox", { name: "Only when I ask" }));
  await userEvent.click(save());
  await waitFor(() => expect(bodyOf(fetch, "/api/profiles/g")).toMatchObject({
    image_provider: "modelark", image_model: MODELARK_MODEL, image_key_profile: "s", image_on_request: true, model: "grok" }));
  expect(bodyOf(fetch, "/api/profiles/g")).not.toHaveProperty("modelark_key");
});

it("asks for a key again when the shared one is given up", async () => {
  const fetch = openGrok({ ...grok, image_provider: "modelark", image_model: MODELARK_MODEL, modelark_configured: true, image_key_profile: "s" });
  await editFirst();
  expect(save().disabled).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "ModelArk key" }));
  await userEvent.click(await screen.findByRole("option", { name: "Use a separate key" }));
  expect(save().disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("ModelArk API key"), "stub-own");
  await userEvent.click(save());
  await waitFor(() => expect(bodyOf(fetch, "/api/profiles/g")).toMatchObject({ image_key_profile: "", modelark_key: "stub-own" }));
});

it("needs a key when the provider that lent one is gone", async () => {
  openGrok({ ...grok, image_provider: "modelark", image_model: MODELARK_MODEL, image_key_profile: "gone" }, []);
  await editFirst();
  await userEvent.type(screen.getByLabelText("Name"), "!");
  expect(save().disabled).toBe(true);
  await userEvent.type(screen.getByLabelText("ModelArk API key"), "stub-own");
  expect(save().disabled).toBe(false);
});

const source = "a".repeat(32);
const id = "b".repeat(32);

it("shows which picture a change starts from, and its price", () => {
  const offer: ProposedImage = { id, profile_id: "g", image_provider: "modelark", prompt: "make the hat blue", model: MODELARK_MODEL, size: "1024x1024",
    price: 0.028, suggested: false, reference_fee: null, edit_of: source, edit_sources: [source], character_ids: [], character_names: [], character_ref_count: 0, scene: false, note: null, max_chars: 5000, sizes: [] };
  mockFetch(() => json({}));
  renderWithClient(<ReplyBody chatId="c" content={`[[img:${id}]]`} proposedImages={[offer]} />);
  expect(screen.getByText("Picture change ready to generate")).toBeTruthy();
  expect(screen.getByAltText("The picture that will be changed").getAttribute("src")).toBe(`/api/chats/c/images/${source}`);
  expect(screen.getByRole("textbox", { name: "What to change" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Generate · about $0.028" })).toBeTruthy();
});

it("shows all reference thumbnails on a multi-reference proposal and keeps them on redo", async () => {
  const source2 = "c".repeat(32);
  const offer: ProposedImage = { id, profile_id: "g", image_provider: "modelark", prompt: "combine both", model: MODELARK_MODEL, size: "1536x1536",
    price: 0.036, suggested: false, reference_fee: null, edit_of: source, edit_sources: [source, source2], character_ids: [], character_names: [], character_ref_count: 0, scene: false, note: null, max_chars: 5000, sizes: [] };
  mockFetch(() => json({}));
  const view = renderWithClient(<ReplyBody chatId="c" content={`[[img:${id}]]`} proposedImages={[offer]} />);
  expect(screen.getByText("Picture from 2 references ready to generate")).toBeTruthy();
  expect(screen.getByAltText("Reference picture 1").getAttribute("src")).toBe(`/api/chats/c/images/${source}`);
  expect(screen.getByAltText("Reference picture 2").getAttribute("src")).toBe(`/api/chats/c/images/${source2}`);
  expect(screen.getByRole("button", { name: "Generate · about $0.036" })).toBeTruthy();
  view.unmount();

  const fetch = mockFetch((url) => (url === "/api/profiles"
    ? json({ active: "g", profiles: [{ ...grok, image_model: MODELARK_MODEL }] }) : json({ id: "c", profile_id: null })));
  renderWithClient(<ReplyBody chatId="c" seq={3} content={`[[img:${id}]]`} illustrations={[{ id, url: "/x", prompt: "combine both", editOf: source, editSources: [source, source2] }]} />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit and redo" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({ seq: 3, prompt: "combine both", edit_of: source, edit_sources: [source, source2] }));
});

it("redoes a change from the same original picture", async () => {
  const fetch = mockFetch((url) => (url === "/api/profiles"
    ? json({ active: "g", profiles: [{ ...grok, image_model: MODELARK_MODEL }] }) : json({ id: "c", profile_id: null })));
  renderWithClient(<ReplyBody chatId="c" seq={3} content={`[[img:${id}]]`} illustrations={[{ id, url: "/x", prompt: "make the hat blue", editOf: source }]} />);
  await userEvent.click(await screen.findByRole("button", { name: "Edit and redo" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/chats/c/scene")).toEqual({ seq: 3, prompt: "make the hat blue", edit_of: source }));
});
