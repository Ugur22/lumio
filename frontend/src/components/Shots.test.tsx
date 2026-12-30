// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeShots, openNewShot, openShots, selectShot, useShotsStore } from "../store/shots";
import { json, mockFetch, noContent, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Character, Shot } from "../types";
import { Composer } from "./Composer";
import { ShotsDialog } from "./ShotsDialog";

const at = "2026-01-01T00:00:00Z";
const railing: Shot = { id: "1".repeat(32), name: "Railing", text: "Hands on hips. White railing.", created: at, updated: at };
const cafe: Shot = { id: "2".repeat(32), name: "Café", text: "By the window, evening light.", created: at, updated: at };
const mira: Character = {
  id: "a".repeat(32), name: "Mira", appearance: "silver hair", notes: "", created: at, updated: at,
  images: [{ id: "b".repeat(32), media_type: "image/png", created: at }],
};

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  closeShots();
  selectShot(null);
  vi.unstubAllGlobals();
});

function composer(props: { pinned?: string[]; imageOnly?: boolean; dialog?: boolean } = {}) {
  const onSend = vi.fn();
  mockFetch((_, init) => (init?.method === "POST" ? json(railing, 201) : json([railing, cafe])));
  renderWithClient(
    <>
    <Composer
      disabled={false} vision={false} imageOnly={props.imageOnly ?? true} providerName="Seedream" locksFace
      characters={[mira]} pinnedCharacterIds={props.pinned ?? [mira.id]}
      onTogglePinCharacter={() => undefined} onManageCharacters={() => undefined}
      onSend={onSend} onStop={() => undefined}
    />
    {props.dialog && <ShotsDialog />}
    </>,
  );
  return onSend;
}

describe("Shots in the composer", () => {
  const input = () => screen.getByLabelText("Message") as HTMLTextAreaElement;
  const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

  it("sends a selected shot with an empty input, again and again", async () => {
    const onSend = composer();
    expect(screen.getByText("Face and look locked")).toBeTruthy();

    await userEvent.click(await screen.findByRole("button", { name: "Railing" }));
    expect(input().value).toBe("");
    expect(input().placeholder).toBe("Add a change, or just send");
    await userEvent.keyboard("{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onSend.mock.calls).toEqual([[railing.text, [], false, true], [railing.text, [], false, true]]);
    expect(pressed("Railing")).toBe("true");
  });

  it("adds typed words as a change, swaps shots, and turns one off", async () => {
    const onSend = composer();
    await userEvent.click(await screen.findByRole("button", { name: "Railing" }));
    await userEvent.click(screen.getByRole("button", { name: "Café" }));
    await userEvent.type(input(), "wearing a red dress{Enter}");
    expect(onSend).toHaveBeenLastCalledWith(`${cafe.text}\nwearing a red dress`, [], false, true);

    await userEvent.click(screen.getByRole("button", { name: "Café" }));
    expect(pressed("Café")).toBe("false");
    await userEvent.keyboard("{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("puts the scene in the input to change it for one picture", async () => {
    const onSend = composer();
    await userEvent.click(await screen.findByRole("button", { name: "Railing" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit text" }));
    expect(input().value).toBe(railing.text);
    await userEvent.type(input(), " Night.{Enter}");
    expect(onSend).toHaveBeenCalledWith(`${railing.text} Night.`, [], false, true);
  });

  it("selects a shot saved from the input and clears the input", async () => {
    composer({ dialog: true });
    await screen.findByRole("button", { name: "Railing" });
    await userEvent.type(input(), railing.text);
    await userEvent.click(screen.getByRole("button", { name: "Save as shot" }));
    await userEvent.type(screen.getByLabelText("Shot name"), "Railing");
    await userEvent.click(screen.getByRole("button", { name: "Save shot" }));
    await waitFor(() => expect(useShotsStore.getState().selected?.id).toBe(railing.id));
    expect(input().value).toBe("");
  });

  it("never adds a selected shot to a message when its chip is hidden", async () => {
    selectShot(railing);
    const onSend = composer({ pinned: [] });
    await userEvent.type(input(), "hello{Enter}");
    expect(onSend).toHaveBeenCalledWith("hello", [], false, true);
  });

  it("stays out of the way without an active character or when no picture will be made", () => {
    composer({ pinned: [] });
    expect(screen.queryByRole("group", { name: "Shots" })).toBeNull();
    cleanup();
    composer({ imageOnly: false });
    expect(screen.queryByRole("group", { name: "Shots" })).toBeNull();
    expect(screen.queryByText("Face and look locked")).toBeNull();
  });
});

describe("ShotsDialog", () => {
  it("saves a new shot from a picture's prompt", async () => {
    const fetch = mockFetch((_, init) => (init?.method === "POST" ? json(railing, 201) : json([])));
    openNewShot(railing.text);
    renderWithClient(<ShotsDialog />);

    await userEvent.type(screen.getByLabelText("Shot name"), "Railing");
    await userEvent.click(screen.getByRole("button", { name: "Save shot" }));

    await waitFor(() => expect(screen.queryByLabelText("Shot name")).toBeNull());
    const call = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    expect(call?.[0]).toBe("/api/shots");
    expect(JSON.parse(call?.[1]?.body as string)).toEqual({ name: "Railing", text: railing.text });
  });

  it("deletes only on the second press", async () => {
    const fetch = mockFetch((_, init) => (init?.method === "DELETE" ? noContent() : json([railing])));
    const deletes = () => fetch.mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => url);
    openShots();
    renderWithClient(<ShotsDialog />);

    await userEvent.click(await screen.findByRole("button", { name: "Delete Railing" }));
    expect(deletes()).toEqual([]);
    selectShot(railing);
    await userEvent.click(screen.getByRole("button", { name: "Confirm deleting Railing" }));
    await waitFor(() => expect(deletes()).toEqual([`/api/shots/${railing.id}`]));
    await waitFor(() => expect(useShotsStore.getState().selected).toBeNull());
  });
});
