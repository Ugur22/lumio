// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveCharacterChips, CharacterPickerButton } from "./CharacterPicker";
import { CharactersDialog } from "./CharactersDialog";
import { Composer } from "./Composer";
import { ProposedImageCard } from "./ProposedImageCard";
import { SaveCharacterModal } from "./SaveCharacterModal";
import { useProposals } from "../store/proposals";
import { bodyOf, json, mockFetch, renderWithClient, stubResizeObserver } from "../test/helpers";
import type { Character, ProposedImage } from "../types";

const CHAR_A = "1".repeat(32);
const CHAR_B = "2".repeat(32);
const IMG_1 = "a".repeat(32);
const IMG_2 = "b".repeat(32);
const CHAT_ID = "c".repeat(32);
const OFFER_ID = "d".repeat(32);

const mira: Character = {
  id: CHAR_A,
  name: "Mira",
  appearance: "silver hair, green coat",
  notes: "",
  images: [{ id: IMG_1, media_type: "image/png", created: "2026-01-01T00:00:00Z" }],
  created: "2026-01-01T00:00:00Z",
  updated: "2026-01-01T00:00:00Z",
};

const kai: Character = {
  id: CHAR_B,
  name: "Kai",
  appearance: "red scarf",
  notes: "",
  images: [{ id: IMG_2, media_type: "image/png", created: "2026-01-01T00:00:00Z" }],
  created: "2026-01-01T00:00:00Z",
  updated: "2026-01-01T00:00:00Z",
};

beforeEach(() => {
  stubResizeObserver();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, characters: {}, busy: {} });
});

function methodBodyOf(fetch: ReturnType<typeof mockFetch>, url: string, method: string): unknown {
  const call = fetch.mock.calls.find(([u, init]) => u === url && init?.method === method);
  return call?.[1]?.body ? JSON.parse(call[1].body as string) : undefined;
}

describe("CharactersDialog", () => {
  it("lists saved characters, supports pinning directly from the card, and creates a new one", async () => {
    const onTogglePin = vi.fn();
    const fetch = mockFetch((url, init) => {
      if (url === "/api/characters" && init?.method === "POST") {
        return json({ ...kai, id: CHAR_B, name: "Kai", appearance: "red scarf" }, 201);
      }
      return json([mira]);
    });

    renderWithClient(<CharactersDialog open onClose={() => undefined} pinnedIds={[]} onTogglePin={onTogglePin} />);
    expect(await screen.findByText("Mira")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /Pin to chat/i }));
    expect(onTogglePin).toHaveBeenCalledWith(mira.id);

    await userEvent.click(screen.getByRole("button", { name: /New character/i }));
    await userEvent.type(screen.getByLabelText("Character name"), "Kai");
    await userEvent.type(screen.getByLabelText("Personality & lore"), "Impulsive cartographer");
    await userEvent.type(screen.getByLabelText("Visual appearance"), "red scarf");
    await userEvent.click(screen.getByRole("button", { name: "Create character" }));

    await waitFor(() =>
      expect(methodBodyOf(fetch, "/api/characters", "POST")).toMatchObject({
        name: "Kai",
        notes: "Impulsive cartographer",
        appearance: "red scarf",
        images: [],
      }),
    );
  });
});

describe("CharacterPickerButton and ActiveCharacterChips", () => {
  it("picks for a message, pins for a chat, and shows removable chips", async () => {
    const onTogglePick = vi.fn();
    const onTogglePin = vi.fn();
    const onManage = vi.fn();

    renderWithClient(
      <>
        <ActiveCharacterChips
          characters={[mira, kai]}
          pinnedIds={[mira.id]}
          pickedIds={[kai.id]}
          onUnpin={onTogglePin}
          onUnpick={onTogglePick}
        />
        <CharacterPickerButton
          characters={[mira, kai]}
          pinnedIds={[mira.id]}
          pickedIds={[kai.id]}
          locked={false}
          onTogglePick={onTogglePick}
          onTogglePin={onTogglePin}
          onManage={onManage}
        />
      </>,
    );

    expect(screen.getByRole("button", { name: "Characters (2 active)" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Unpin Mira from chat" }));
    expect(onTogglePin).toHaveBeenCalledWith(mira.id);

    await userEvent.click(screen.getByRole("button", { name: "Remove Kai from message" }));
    expect(onTogglePick).toHaveBeenCalledWith(kai.id);

    await userEvent.click(screen.getByRole("button", { name: "Characters (2 active)" }));
    await userEvent.click(screen.getByRole("button", { name: "Pin Kai to chat" }));
    expect(onTogglePin).toHaveBeenCalledWith(kai.id);
  });

  it("shows the Characters button directly on the desktop composer bar and lets you pick or pin", async () => {
    const user = userEvent.setup();
    const onTogglePin = vi.fn();
    const onSend = vi.fn();
    renderWithClient(
      <Composer
        disabled={false}
        vision
        canIllustrate
        providerName="Studio"
        characters={[mira, kai]}
        pinnedCharacterIds={[mira.id]}
        onTogglePinCharacter={onTogglePin}
        onManageCharacters={() => undefined}
        onSend={onSend}
        onStop={() => undefined}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Characters (1 active)" }));
    await user.click(screen.getByRole("button", { name: "Pin Kai to chat" }));
    expect(onTogglePin).toHaveBeenCalledWith(kai.id);
  });
});

describe("SaveCharacterModal", () => {
  it("pre-fills appearance from the image prompt, saves a copy, and pins it to the chat", async () => {
    const fetch = mockFetch((url, init) => {
      if (url === "/api/characters" && init?.method === "POST") return json(mira, 201);
      if (url === `/api/chats/${CHAT_ID}/characters` && init?.method === "PUT") return json([mira]);
      return json([]);
    });
    const onClose = vi.fn();

    renderWithClient(
      <SaveCharacterModal
        source={{ chatId: CHAT_ID, imageId: IMG_1, url: `/api/chats/${CHAT_ID}/images/${IMG_1}`, prompt: "silver hair, green coat" }}
        onClose={onClose}
      />,
    );

    const appearance = screen.getByLabelText("Visual appearance") as HTMLTextAreaElement;
    expect(appearance.value).toBe("silver hair, green coat");

    await userEvent.type(screen.getByLabelText("Character name"), "Mira");
    await userEvent.type(screen.getByLabelText("Personality & lore"), "Calm lighthouse keeper");
    await userEvent.click(screen.getByRole("button", { name: "Save character" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(methodBodyOf(fetch, "/api/characters", "POST")).toMatchObject({
      name: "Mira",
      notes: "Calm lighthouse keeper",
      appearance: "silver hair, green coat",
      from_chat_id: CHAT_ID,
      from_image_ids: [IMG_1],
    });
    expect(methodBodyOf(fetch, `/api/chats/${CHAT_ID}/characters`, "PUT")).toEqual({ character_ids: [mira.id] });
  });
});

describe("ProposedImageCard with character references", () => {
  it("toggles a character off, updates live ModelArk price, and sends character_ids on generate", async () => {
    const offer: ProposedImage = {
      id: OFFER_ID,
      profile_id: "p",
      image_provider: "modelark",
      prompt: "standing on a pier",
      model: "dola-seedream-5-5-261028",
      size: "1536x1536",
      price: 0.028,
      suggested: false,
      reference_fee: null, edit_of: null,
      edit_sources: [],
      character_ids: [mira.id],
      character_names: ["Mira"],
      character_ref_count: 1,
      scene: false,
      note: null,
      max_chars: 5000,
      sizes: [{ size: "1536x1536", price: 0.028 }],
    };
    const fetch = mockFetch((url) => {
      if (url === "/api/characters") return json([mira]);
      return json({ id: CHAT_ID, title: "Test", messages: [] });
    });

    renderWithClient(<ProposedImageCard chatId={CHAT_ID} offer={offer} />);
    expect(await screen.findByRole("button", { name: /Mira/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Generate · about $0.028" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: /Mira/ }));
    expect(await screen.findByRole("button", { name: "Generate · about $0.02" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Generate · about $0.02" }));
    await waitFor(() =>
      expect(bodyOf(fetch, `/api/chats/${CHAT_ID}/images/${OFFER_ID}/generate`)).toEqual({
        price: 0.02,
        prompt: "standing on a pier",
        character_ids: [],
      }),
    );
  });
});
