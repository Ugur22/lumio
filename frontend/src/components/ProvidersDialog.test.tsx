// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { QueryClient } from "@tanstack/react-query";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Profile, TrialStatus } from "../types";
import { bodyOf, json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import { ProvidersDialog } from "./ProvidersDialog";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const trialProfile = {
  id: "trial",
  name: "internal-trial-name",
  base_url: "https://managed.example/v1",
  model: "deepseek-flash",
  needs_key: false,
  configured: true,
  last4: null,
  source: "server",
  key_store: "keychain",
  vision: false,
  image_model: null,
  image_provider: "profile",
  profile_image_model: null,
  modelark_configured: false,
  image_size: "1024x1024",
  image_budget: 0,
  image_confirm: true,
  scene_writer: "",
  scene_writer_model: "",
  image_moderation: "low",
  image_warning: null,
  context_window: null,
  managed: true,
} satisfies Profile;
const ownProfile = { ...trialProfile, id: "own", name: "Groq", base_url: "https://api.groq.com/openai/v1", model: "llama", needs_key: true, last4: "wxyz", source: "keychain", managed: false } satisfies Profile;

const running: TrialStatus = { enrolled: true, limit: 5, used: 2, remaining: 3, ended: false };
const ended: TrialStatus = { enrolled: true, limit: 5, used: 5, remaining: 0, ended: true };

function open(trial: TrialStatus, profiles: Profile[] = [trialProfile]) {
  mockFetch((url) => {
    if (url === "/api/profiles") return json({ active: profiles[0]?.id ?? null, profiles });
    if (url === "/api/trial") return json(trial);
    if (url === "/api/web") return json({ configured: false, key_store: "keychain", last4: null });
    return json({}, 404);
  });
  return renderWithClient(<ProvidersDialog open onClose={() => undefined} />, new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
}

const addButton = () => screen.getByRole("button", { name: /Add provider/ }) as HTMLButtonElement;

describe("ProvidersDialog during the free trial", () => {
  it("shows the managed profile read-only under the label Free trial", async () => {
    open(running);
    expect(await screen.findByText("Free trial")).toBeTruthy();
    expect(screen.getByText(/3 of 5 free messages left/)).toBeTruthy();
    expect(screen.queryByText("internal-trial-name")).toBeNull();
    expect(screen.queryByText(/managed\.example/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("disables Add provider and the web key, and says why", async () => {
    open(running);
    await screen.findByText("Free trial");
    await waitFor(() => expect(addButton().disabled).toBe(true));
    expect(addButton().getAttribute("aria-describedby")).toBe("add-provider-locked");
    expect(screen.getByText("Adding your own provider unlocks when your free trial ends.")).toBeTruthy();
    const tavily = await screen.findByLabelText("Tavily API key");
    expect((tavily as HTMLInputElement).disabled).toBe(true);
  });

  it("enables both once the trial has ended, and keeps the managed row read-only", async () => {
    open(ended);
    await screen.findByText("Free trial");
    await waitFor(() => expect(screen.getByText(/Free trial ended/)).toBeTruthy());
    expect(addButton().disabled).toBe(false);
    expect(screen.queryByText("Adding your own provider unlocks when your free trial ends.")).toBeNull();
    expect((screen.getByLabelText("Tavily API key") as HTMLInputElement).disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("changes nothing for someone without a trial", async () => {
    open({ enrolled: false, limit: 0, used: 0, remaining: 0, ended: false }, [ownProfile]);
    expect(await screen.findByText("Groq")).toBeTruthy();
    expect(addButton().disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("lists the managed profile read-only next to the user's own after the trial", async () => {
    open(ended, [trialProfile, ownProfile]);
    expect(await screen.findByText("Groq")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);
  });
});

it("switches illustration providers independently and remembers the original model", async () => {
  const user = userEvent.setup();
  const venice = { ...ownProfile, name: "Venice", model: "chosen-chat", image_model: "seedream-v5-5" };
  const path = "/api/profiles/own";
  const direct = { ...venice, image_provider: "modelark", image_model: "dola-seedream-5-5-261028",
    profile_image_model: venice.image_model, modelark_configured: true };
  let saved = false;
  const fetch = mockFetch((url) => {
    if (url === path) saved = true;
    if (url === path || url === "/api/profiles") return json({ active: "own", profiles: [saved ? direct : venice] });
    if (url === "/api/profiles/models") return json({ models: ["chosen-chat"] });
    return json({}, 404);
  });
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "ModelArk" }));
  const save = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  await user.type(screen.getByLabelText("ModelArk API key"), "stub-direct");
  await user.click(save);
  await screen.findByText("ModelArk · Seedream 5.5");
  expect(bodyOf(fetch, path)).toMatchObject({ model: "chosen-chat", image_provider: "modelark",
    image_model: direct.image_model, profile_image_model: venice.image_model, modelark_key: "stub-direct" });
  expect(bodyOf(fetch, path)).not.toHaveProperty("key");
  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect((screen.getByLabelText("ModelArk API key") as HTMLInputElement).value).toBe("");
  await user.click(screen.getByRole("button", { name: "Venice" }));
  expect((screen.getByLabelText("Image model (optional)") as HTMLInputElement).value).toBe("seedream-v5-5");
});

it("saves the choice to stop asking before each picture", async () => {
  const user = userEvent.setup();
  const venice = { ...ownProfile, name: "Venice", image_model: "seedream-v5-5" };
  const fetch = mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "own", models: [], profiles: [venice] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByText("Illustrations"));
  const ask = screen.getByRole("checkbox", { name: "Ask before generating" });
  expect(ask.getAttribute("aria-checked")).toBe("true");
  await user.click(ask);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(bodyOf(fetch, "/api/profiles/own")).toMatchObject({ image_confirm: false }));
});

it("keeps the ModelArk key after a failed save so it can be sent again", async () => {
  const user = userEvent.setup();
  const venice = { ...ownProfile, name: "Venice", image_model: "seedream-v5-5" };
  const sent: unknown[] = [];
  mockFetch((url, init) => {
    if (url === "/api/profiles/own") {
      sent.push(JSON.parse(String(init?.body)));
      if (sent.length === 1) return json({ detail: "Try again" }, 503);
    }
    return url.startsWith("/api/profiles") ? json({ active: "own", models: [], profiles: [venice] }) : json({}, 404);
  });
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("button", { name: "ModelArk" }));
  await user.type(screen.getByLabelText("ModelArk API key"), "stub-direct");
  const save = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
  await user.click(save);
  await screen.findByText("Try again");
  expect((screen.getByLabelText("ModelArk API key") as HTMLInputElement).value).toBe("stub-direct");
  expect(save.disabled).toBe(false);
  await user.click(save);
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]).toMatchObject({ modelark_key: "stub-direct" });
});

it.each([["https://api.venice.ai/api/v1", true], ["https://api.x.ai/v1", false]])("offers size and moderation only where they are sent: %s", async (base_url, shown) => {
  const user = userEvent.setup();
  const own = { ...ownProfile, base_url, image_model: "img" };
  mockFetch((url) => (url.startsWith("/api/profiles") ? json({ active: "own", models: [], profiles: [own] }) : json({}, 404)));
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  await user.click(screen.getByText("Illustrations"));
  expect(Boolean(screen.queryByText("Image size"))).toBe(shown);
  expect(Boolean(screen.queryByText("Moderation"))).toBe(shown);
});
