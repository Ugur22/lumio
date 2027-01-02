// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatKey } from "../hooks/useChats";
import { useCharacterPicks } from "../store/characterPicks";
import { answered, button, deferred, id, chatWith, offer, picture, posts, reset } from "../test/brainstorm";
import { json, mockFetch, ownProfile, renderWithClient, stubMatchMedia } from "../test/helpers";
import { LiveTurn } from "../test/LiveTurn";
import type { Character, FailedImage, ProposedImage } from "../types";

const character = (id: string, name: string, photos: number): Character => ({
  id: id.repeat(32), name, appearance: "", notes: "", created: "", updated: "",
  images: Array.from({ length: photos }, (_, i) => ({ id: `${i}`.repeat(32), media_type: "image/png" as const, created: "" })),
});
const ada = character("1", "Ada", 1);
const ben = character("2", "Ben", 2);
const priced: ProposedImage = { ...offer, image_provider: "modelark", model: "dola-seedream-5-5-261028", size: "1536x1536", price: 0.02 };

beforeEach(reset);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useCharacterPicks.getState().clearAll();
});

interface Setup { shown?: ProposedImage; pinned?: Character[]; picked?: Character[]; library?: () => Response | Promise<Response>; pins?: () => Response; older?: boolean; generate?: () => Response | Promise<Response> }

function open({ shown = priced, pinned = [], picked = [], library = () => json([ada, ben]), pins = () => json(pinned), older = false, generate }: Setup) {
  stubMatchMedia();
  for (const c of picked) useCharacterPicks.getState().toggle("c", c.id);
  const chat = chatWith({ storm: { steps: [answered], offer_id: shown.id }, offers: [shown], uploads: [picture("a")] });
  if (older) chat.messages.push({ ...chat.messages[1]!, brainstorm: { ...chat.messages[1]!.brainstorm!, id: "e".repeat(32), offer_id: null } });
  const after = chatWith({ storm: { steps: [answered], offer_id: shown.id } });
  const fetch = mockFetch((url, init) => {
    if (url === "/api/profiles") return json({ active: "own", profiles: [{ ...ownProfile, image_confirm: false }] });
    if (url === "/api/characters") return library();
    if (url === "/api/chats/c/characters") return pins();
    if (init?.method === "POST") return generate?.() ?? json(after);
    return json(init?.method === "DELETE" ? after : chat);
  });
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(chatKey("c"), chat);
  renderWithClient(<LiveTurn />, client);
  return fetch;
}

const enabled = async (name: string) => {
  await waitFor(() => expect((button(name) as HTMLButtonElement).disabled).toBe(false));
  return button(name);
};
const sent = async (fetch: ReturnType<typeof open>) => {
  await waitFor(() => expect(posts(fetch)[0]).toBeTruthy());
  return posts(fetch)[0]!.body;
};
const picks = () => useCharacterPicks.getState().picks;

it("makes a new picture with the pinned and picked characters, each once, and uses up the picks", async () => {
  const fetch = open({ pinned: [ada], picked: [ben, ada] });
  expect(await screen.findByRole("button", { name: /Ada/, pressed: true })).toBeTruthy();
  await userEvent.click(await enabled("Make the picture · about $0.044"));
  expect(await sent(fetch)).toMatchObject({ price: 0.044, character_ids: [ada.id, ben.id] });
  await waitFor(() => expect(picks()).toEqual({}));
});

it("changes a picture with only the picked characters", async () => {
  const source = "a".repeat(32);
  const fetch = open({ shown: { ...priced, edit_of: source, edit_sources: [source], price: 0.028 }, pinned: [ada], picked: [ben] });
  await userEvent.click(await enabled("Make the change · about $0.044"));
  expect(await sent(fetch)).toMatchObject({ price: 0.044, character_ids: [ben.id] });
});

it("leaves out an unticked character, whose pick stays for the next message", async () => {
  const fetch = open({ picked: [ada, ben] });
  await enabled("Make the picture · about $0.044");
  await userEvent.click(button(/Ben/));
  await userEvent.click(await enabled("Make the picture · about $0.028"));
  expect(await sent(fetch)).toMatchObject({ price: 0.028, character_ids: [ada.id] });
  await waitFor(() => expect(picks()).toEqual({ c: [ben.id] }));
});

it("takes in a character picked while the card is open", async () => {
  open({});
  await enabled("Make the picture · about $0.02");
  act(() => useCharacterPicks.getState().toggle("c", ada.id));
  expect(await enabled("Make the picture · about $0.028")).toBeTruthy();
});

it("sends no characters when there are none", async () => {
  const fetch = open({});
  await userEvent.click(await enabled("Make the picture · about $0.02"));
  expect(await sent(fetch)).not.toHaveProperty("character_ids");
  expect(screen.queryByText(/Character references/)).toBeNull();
});

it("waits for the characters, and offers another try when they fail to load", async () => {
  let fail = true;
  open({ picked: [ada], library: () => (fail ? json({ detail: "No." }, 500) : json([ada])) });
  expect((button(/^Make the picture/) as HTMLButtonElement).disabled).toBe(true);
  await screen.findByText(/could not be loaded/);
  expect((button(/^Make the picture/) as HTMLButtonElement).disabled).toBe(true);
  fail = false;
  await userEvent.click(button("Try again"));
  expect(await enabled("Make the picture · about $0.028")).toBeTruthy();
});

it("uses up the picks when the picture is skipped, but not when making it failed", async () => {
  open({ picked: [ada], generate: () => json({ detail: "No." }, 502) });
  await userEvent.click(await enabled("Make the picture · about $0.028"));
  await screen.findByText("No.");
  expect(picks()).toEqual({ c: [ada.id] });
  await userEvent.click(await enabled("Not now"));
  await waitFor(() => expect(picks()).toEqual({}));
});

it("uses picks kept from a message sent during the questions, and uses them up", async () => {
  useCharacterPicks.setState({ kept: { c: [ada.id] } });
  const fetch = open({ picked: [ben] });
  await userEvent.click(await enabled("Make the picture · about $0.044"));
  expect(await sent(fetch)).toMatchObject({ character_ids: [ada.id, ben.id] });
  await waitFor(() => expect(useCharacterPicks.getState()).toMatchObject({ picks: {}, kept: {} }));
});

it("leaves an older card alone: its price, its characters, and the picks when it is made", async () => {
  const fetch = open({ older: true, pinned: [ada], picked: [ada, ben] });
  await userEvent.click(await enabled("Make the picture · about $0.028"));
  expect(screen.queryByRole("button", { name: /Ben/ })).toBeNull();
  expect(await sent(fetch)).toMatchObject({ price: 0.028, character_ids: [ada.id] });
  await waitFor(() => expect(screen.queryByText(/Making your picture/)).toBeNull());
  expect(picks()).toEqual({ c: [ada.id, ben.id] });
});

it("blocks the picture when the pins fail to load, until a retry works", async () => {
  let fail = true;
  const fetch = open({ pins: () => (fail ? json({ detail: "No." }, 500) : json([ada])) });
  await screen.findByText(/could not be loaded/);
  await userEvent.click(button(/^Make the picture/));
  expect(posts(fetch)).toEqual([]);
  fail = false;
  await userEvent.click(button("Try again"));
  expect(await enabled("Make the picture · about $0.028")).toBeTruthy();
});

it("shows a pinned character that the loaded library does not know yet", async () => {
  open({ pinned: [ada], library: () => json([]) });
  expect(await screen.findByRole("button", { name: /Ada/, pressed: true })).toBeTruthy();
});

it("makes one picture on a double click, and keeps the picks until it is there", async () => {
  const wait = deferred();
  const fetch = open({ picked: [ada], generate: wait.reply });
  const make = await enabled("Make the picture · about $0.028");
  // Both clicks in one batch: the button has not been drawn as disabled yet.
  act(() => { make.click(); make.click(); });
  await sent(fetch);
  await act(async () => undefined);
  expect(posts(fetch)).toHaveLength(1);
  expect(picks()).toEqual({ c: [ada.id] });
  await act(async () => wait.resolve(json(chatWith({ storm: { steps: [answered], offer_id: picture("f").id }, images: [picture("f")] }))));
  await waitFor(() => expect(picks()).toEqual({}));
});

it("keeps the card and its characters when making the picture fails", async () => {
  open({ picked: [ada, ben], generate: () => json({ detail: "No." }, 502) });
  await enabled("Make the picture · about $0.044");
  await userEvent.click(button(/Ben/));
  await userEvent.click(await enabled("Make the picture · about $0.028"));
  await screen.findByText("No.");
  expect(button(/Ada/).getAttribute("aria-pressed")).toBe("true");
  expect(button(/Ben/).getAttribute("aria-pressed")).toBe("false");
  expect(await enabled("Make the picture · about $0.028")).toBeTruthy();
});

it("keeps the characters through a refused picture and its retry, which is offered first", async () => {
  const failure = { id: "9".repeat(32), prompt: "x", detail: "Refused", suggested_prompt: "softer", status: 422, profile_id: "own",
    image_provider: "modelark", recommended_model: null, credits_refunded: null } as unknown as FailedImage;
  const again = { ...priced, id: "8".repeat(32), prompt: "softer" };
  const replies = [
    chatWith({ storm: { steps: [answered], offer_id: failure.id }, failures: [failure] }),
    chatWith({ storm: { steps: [answered], offer_id: again.id }, offers: [again] }),
  ];
  const fetch = open({ picked: [ada, ben], generate: () => json(replies.shift()) });
  await enabled("Make the picture · about $0.044");
  await userEvent.click(button(/Ben/));
  await userEvent.click(await enabled("Make the picture · about $0.028"));
  await userEvent.click(await screen.findByRole("button", { name: "Retry with suggestion" }));
  expect(await enabled("Make the picture · about $0.028")).toBeTruthy();
  expect(posts(fetch)[1]!.url).toContain("propose=true");
  expect(useCharacterPicks.getState()).toMatchObject({ picks: { c: [ada.id, ben.id] }, unticked: { [id]: [ben.id] } });
});
