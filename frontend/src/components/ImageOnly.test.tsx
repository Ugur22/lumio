// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MODELARK_MODEL } from "../lib/providers";
import { bodyOf, json, mockFetch, renderWithClient, seedreamProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Chat } from "../types";
import { Composer } from "./Composer";
import { ProvidersDialog } from "./ProvidersDialog";
import { ProviderSwitcher } from "./ProviderSwitcher";
import { SummaryTab } from "./SummaryTab";
import { Turn } from "./Turn";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function serve(profiles: unknown[] = [seedreamProfile]) {
  return mockFetch((url) => {
    if (url.startsWith("/api/profiles")) return json({ active: "s", profiles });
    return url.startsWith("/api/chats/") ? json({ id: "c", profile_id: null }) : json({}, 404);
  });
}

it("adds a provider with only a key and picture settings", async () => {
  const user = userEvent.setup();
  const fetch = serve([]);
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  await user.click(await screen.findByRole("button", { name: /Add provider/ }));
  await user.click(screen.getByRole("button", { name: "Provider" }));
  await user.click(await screen.findByRole("option", { name: "Seedream 5.5 (images only)" }));
  for (const gone of ["Base URL", "Context window (tokens, optional)", "Can read images"]) expect(screen.queryByLabelText(gone)).toBeNull();
  expect(screen.queryByText("Scene writer")).toBeNull();
  const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  await user.type(screen.getByLabelText("ModelArk API key"), "stub-ark");
  await user.click(save);
  const posted = () => fetch.mock.calls.find(([url, init]) => url === "/api/profiles" && init?.method === "POST");
  await waitFor(() => expect(posted()).toBeTruthy());
  expect(JSON.parse(String(posted()?.[1]?.body))).toMatchObject({
    name: "Seedream 5.5", model: MODELARK_MODEL, image_only: true, image_provider: "modelark", image_confirm: true, key: "stub-ark" });
  expect(fetch.mock.calls.some(([url]) => url === "/api/profiles/models")).toBe(false);
});

it("lists it as images only and edits its settings", async () => {
  const user = userEvent.setup();
  const fetch = serve();
  renderWithClient(<ProvidersDialog open onClose={() => undefined} />);
  expect(await screen.findByText(/Images only · Key in keychain ending in 1234/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const save = screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  await user.click(screen.getByRole("checkbox", { name: "Ask before generating" }));
  await user.click(save);
  await waitFor(() => expect(bodyOf(fetch, "/api/profiles/s")).toMatchObject({ image_confirm: false }));
});

it("sends the message as a picture request, with reference upload enabled and chat tools hidden", () => {
  const onSend = vi.fn();
  render(<Composer disabled={false} vision={false} canIllustrate imageOnly providerName="Seedream" onSend={onSend} onStop={() => undefined} />);
  for (const tool of ["Search the web", "Illustrate the reply"]) expect(screen.queryByRole("button", { name: tool })).toBeNull();
  const attach = screen.getByRole("button", { name: "Attach images" });
  expect(attach.getAttribute("aria-disabled")).toBe("false");
  const box = screen.getByPlaceholderText("Describe the picture you want…");
  fireEvent.change(box, { target: { value: "a foggy harbor" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("a foggy harbor", [], false, true);
});

it("offers no model to pick", async () => {
  const user = userEvent.setup();
  serve();
  renderWithClient(<ProviderSwitcher chatId={null} pendingModel={null} onPendingModel={() => undefined} onManage={() => undefined} />);
  const trigger = await screen.findByRole("button", { name: /Seedream 5\.5, Images only/ });
  expect(trigger.textContent).toBe("Seedream 5.5");
  expect(screen.queryByText(MODELARK_MODEL)).toBeNull();
  await user.click(trigger);
  expect(await screen.findByText(/Each message becomes a picture/)).toBeTruthy();
  expect(screen.queryByLabelText("Search or type a model ID")).toBeNull();
});

it("does not offer to write a summary or a scene description", async () => {
  const fetch = serve();
  const chat = { id: "c", profile_id: null, summary: "", summary_upto: 0, messages: [] } as unknown as Chat;
  renderWithClient(
    <>
      <SummaryTab chat={chat} draft={{ text: "", upto: 0, proposed: false }} onChange={() => undefined} />
      <Turn question="q" reply={{ kind: "text", content: "Hello.", chatId: "c", seq: 1 }} />
    </>,
  );
  expect(await screen.findByText(/only makes pictures, so it can't write a summary/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Generate" })).toBeNull();
  await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/chats/c", expect.anything()));
  expect(screen.queryByRole("button", { name: "Picture this scene" })).toBeNull();
});
