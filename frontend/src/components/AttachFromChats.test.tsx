// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatKey } from "../hooks/useChats";
import { useSpoilers } from "../store/spoilers";
import { json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import { Composer } from "./Composer";

vi.mock("../lib/images", async (original) => ({
  ...(await original<typeof import("../lib/images")>()),
  prepareImage: async (blob: Blob) => ({
    id: crypto.randomUUID(),
    preview: "blob:x",
    upload: { media_type: "image/jpeg", data: await blob.text() },
  }),
}));

const id = (n: number) => String(n).repeat(32);
const now = "2027-01-01T10:00:00Z";

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
  useSpoilers.getState().reset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup({ own = [1, 2], others = [3], props = {} }: { own?: number[]; others?: number[]; props?: object } = {}) {
  const onSend = vi.fn();
  const fetched = mockFetch((url) => {
    const image = /\/images\/(\d)/.exec(url)?.[1];
    if (image) return image === "9" ? json({ detail: "This image has expired" }, 410) : new Response(image);
    if (url.includes("/api/media")) {
      const q = new URL(url, "http://x").searchParams.get("q");
      const items = q === "nothing" ? [] : others.map((n) => ({
        id: id(n), kind: "image", media_type: "image/png", chat_id: "c2", chat_title: "Harbour", archived: false,
        role: "assistant", message_index: 1, created: now, prompt: `Other ${n}`, edit_sources: [],
      }));
      return json({ items, total: items.length, images: items.length, videos: 0, has_more: false });
    }
    return json({
      id: "c1", title: "Mine",
      messages: own.map((n) => ({
        role: "assistant", content: "", created: now, videos: [],
        images: [{ id: id(n), media_type: "image/png", prompt: `Own ${n}`, edit_sources: [] }],
      })),
    });
  });
  const { client } = renderWithClient(
    <Composer disabled={false} vision providerName="Dolphin" chatId="c1" onSend={onSend} onStop={() => undefined} {...props} />,
  );
  return { user: userEvent.setup(), onSend, fetched, client };
}

async function openPicker(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Add to message" }));
  await user.click(screen.getByRole("button", { name: "Attach from your chats" }));
  return within(await screen.findByRole("dialog", { name: "Add pictures" }));
}

describe("Attach from your chats", () => {
  it("attaches from this chat and another one, in the order picked", async () => {
    const { user, onSend } = setup();
    const dialog = await openPicker(user);
    await user.click(await dialog.findByRole("button", { name: /Own 2/ }));
    await user.click(dialog.getByRole("button", { name: "All chats" }));
    await user.click(await dialog.findByRole("button", { name: /Other 3 from Harbour/ }));
    await user.click(dialog.getByRole("button", { name: "This chat" }));
    await user.click(dialog.getByRole("button", { name: /Own 1/ }));
    await user.click(dialog.getByRole("button", { name: "Add (3)" }));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Remove/ })).toHaveLength(3));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.type(screen.getByLabelText("Message"), "look{Enter}");
    expect(onSend.mock.calls[0]?.[1].map((a: { upload: { data: string } }) => a.upload.data)).toEqual(["2", "3", "1"]);
  });

  it("opens on all chats in a new chat, and searches there", async () => {
    const { user } = setup({ props: { chatId: null } });
    const dialog = await openPicker(user);
    expect(await dialog.findByRole("button", { name: /Other 3/ })).toBeTruthy();
    expect(dialog.queryByRole("button", { name: "This chat" })).toBeNull();
    await user.type(dialog.getByRole("searchbox"), "nothing");
    expect(await dialog.findByText("No matching pictures")).toBeTruthy();
  });

  it("stops at six per message, counting what is already attached", async () => {
    const { user } = setup({ own: [1, 2, 3, 4, 5, 6, 7] });
    let dialog = await openPicker(user);
    await user.click(await dialog.findByRole("button", { name: /Own 1/ }));
    await user.click(dialog.getByRole("button", { name: "Add (1)" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    dialog = await openPicker(user);
    for (const n of [2, 3, 4, 5, 6]) await user.click(await dialog.findByRole("button", { name: new RegExp(`Own ${n}`) }));
    expect(dialog.getByRole("status").textContent).toContain("Limit of 6");
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: /Own 7/ }).disabled).toBe(true);
    await user.click(dialog.getByRole("button", { name: /Own 2/ }));
    expect(dialog.getByRole("button", { name: "Add (4)" })).toBeTruthy();
  });

  it("needs a blurred picture to be revealed before it can be picked", async () => {
    useSpoilers.getState().veilIds([id(1)]);
    const { user } = setup({ own: [1] });
    const dialog = await openPicker(user);
    const tile = await dialog.findByRole<HTMLButtonElement>("button", { name: /Own 1/ });
    expect(tile.disabled).toBe(true);
    await user.click(dialog.getByRole("button", { name: "Reveal hidden image" }));
    await waitFor(() => expect(tile.disabled).toBe(false));
    expect(tile.getAttribute("aria-pressed")).toBe("false");
    await user.click(tile);
    expect(tile.getAttribute("aria-pressed")).toBe("true");
  });

  it("attaches the rest when one picture has expired, and says so", async () => {
    const { user } = setup({ own: [1, 9] });
    const dialog = await openPicker(user);
    await user.click(await dialog.findByRole("button", { name: /Own 9/ }));
    await user.click(dialog.getByRole("button", { name: /Own 1/ }));
    await user.click(dialog.getByRole("button", { name: "Add (2)" }));
    expect(await screen.findByText("That picture is no longer stored.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Remove/ })).toHaveLength(1);
  });

  it("is not offered when the provider can't read images", async () => {
    const { user } = setup({ props: { vision: false } });
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    expect(screen.queryByRole("button", { name: "Attach from your chats" })).toBeNull();
  });

  it("has its own button for an image-only provider", async () => {
    const { user } = setup({ props: { vision: false, imageOnly: true } });
    await user.click(screen.getByRole("button", { name: "Attach from your chats" }));
    expect(await screen.findByRole("dialog", { name: "Add pictures" })).toBeTruthy();
  });

  it("attaches once when Add is clicked twice", async () => {
    const { user, fetched } = setup();
    const dialog = await openPicker(user);
    await user.click(await dialog.findByRole("button", { name: /Own 1/ }));
    const add = dialog.getByRole("button", { name: "Add (1)" });
    fireEvent.click(add);
    fireEvent.click(add);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fetched.mock.calls.filter(([url]) => String(url).includes("/images/") )).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: /Remove/ })).toHaveLength(1);
  });

  it("stays on All chats when this chat gets its first picture meanwhile", async () => {
    const { user, client } = setup({ own: [] });
    const dialog = await openPicker(user);
    await dialog.findByRole("button", { name: /Other 3/ });
    act(() => {
      client.setQueryData(chatKey("c1"), {
        id: "c1",
        messages: [{ role: "assistant", content: "", created: now, videos: [], images: [{ id: id(1), media_type: "image/png", edit_sources: [] }] }],
      });
    });
    expect(dialog.getByRole("button", { name: "All chats" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a file dropped on the picker out of the message", async () => {
    const { user } = setup();
    await openPicker(user);
    const file = new File(["x"], "a.png", { type: "image/png" });
    fireEvent.drop(screen.getByRole("dialog"), { dataTransfer: { files: [file], types: ["Files"] } });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("asks where from on a phone with an image-only provider", async () => {
    stubMatchMedia(true);
    const { user } = setup({ props: { vision: false, imageOnly: true } });
    await user.click(screen.getByRole("button", { name: "Attach images" }));
    await user.click(await screen.findByRole("button", { name: /From your chats/ }));
    expect(await screen.findByRole("dialog", { name: "Add pictures" })).toBeTruthy();
  });
});
