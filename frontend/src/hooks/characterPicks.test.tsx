// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Composer } from "../components/Composer";
import { resetClientState } from "../lib/sessionReset";
import { useCharacterPicks } from "../store/characterPicks";
import { mockFetch, noContent, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import type { Character } from "../types";
import { useDeleteChat } from "./useChats";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useCharacterPicks.getState().clearAll();
});

const DRAFT = "draft:1";
const picks = () => useCharacterPicks.getState().picks;
const pick = (key: string, id: string) => act(() => useCharacterPicks.getState().toggle(key, id));

it("forgets the picks of a deleted chat, and all of them on sign-out", async () => {
  pick("c1", "ada");
  pick("c2", "ada");
  mockFetch(() => noContent());
  const client = new QueryClient();
  const Delete = () => { const remove = useDeleteChat(); return <button onClick={() => remove.mutate("c1")}>Delete</button>; };
  render(<QueryClientProvider client={client}><Delete /></QueryClientProvider>);
  await userEvent.click(screen.getByText("Delete"));
  await waitFor(() => expect(picks()).toEqual({ c2: ["ada"] }));
  act(() => resetClientState(client));
  expect(picks()).toEqual({});
});

it("shows the picks of the chat the composer is in, and sends them", async () => {
  stubMatchMedia();
  stubResizeObserver();
  const ada = { id: "ada", name: "Ada", appearance: "", notes: "", images: [], created: "", updated: "" } satisfies Character;
  const onSend = vi.fn();
  const ui = (chatId: string | null) => (
    <Composer disabled={false} vision canIllustrate providerName="Studio" chatId={chatId} chatKey={chatId ?? DRAFT} characters={[ada]}
      onTogglePinCharacter={() => undefined} onManageCharacters={() => undefined} onSend={onSend} onStop={() => undefined} />
  );
  pick("c1", "ada");
  const view = renderWithClient(ui("c2"));
  expect(screen.queryByRole("button", { name: "Remove Ada from message" })).toBeNull();
  view.rerender(<QueryClientProvider client={view.client}>{ui("c1")}</QueryClientProvider>);
  expect(screen.getByRole("button", { name: "Remove Ada from message" })).toBeTruthy();
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "draw her{Enter}");
  expect(onSend.mock.calls[0]?.[6]).toEqual(["ada"]);
});
