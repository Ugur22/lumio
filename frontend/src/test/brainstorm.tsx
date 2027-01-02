import { QueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import { chatKey } from "../hooks/useChats";
import { useProposals } from "../store/proposals";
import type { Brainstorm, Chat, FailedImage, ImageRef, ProposedImage } from "../types";
import { json, mockFetch, ownProfile, renderWithClient, stubMatchMedia } from "./helpers";
import { LiveTurn } from "./LiveTurn";

export const id = "b".repeat(32);
export const PATH = "/api/chats/c/brainstorm";
export const moment = { topic: "Moment", question: "What moment are we in?", multi: false, answers: [] as string[], options: [
  { label: "A storm is arriving", hint: "Dark sky" }, { label: "The morning after", hint: "Calm water" }] };
export const extras = { topic: "Also there", question: "What else belongs in it?", multi: true, answers: [] as string[], options: [
  { label: "Gulls", hint: "Movement" }, { label: "A ship", hint: "" }] };
export const answered = { ...moment, answers: ["midnight"] };

export const offer: ProposedImage = {
  id: "d".repeat(32), profile_id: "own", image_provider: "profile", prompt: "A keeper at midnight", model: "painter",
  size: "1792x1024", price: 0.04, suggested: false, reference_fee: null, edit_of: null, edit_sources: [], character_ids: [], character_names: [], character_ref_count: 0, scene: true, note: null, max_chars: 5000, sizes: [],
};
export const picture = (digit: string): ImageRef => ({ id: digit.repeat(32), prompt: `picture ${digit}`, model: null, size: null, edit_of: null, edit_sources: [], character_ids: [], media_type: "image/png", created: null, scene: true });

export interface State {
  storm?: Partial<Brainstorm>;
  offers?: ProposedImage[];
  images?: ImageRef[];
  uploads?: ImageRef[];
  failures?: FailedImage[];
}

// A chat whose second message holds the card; `markers` are the ids after the card's own, in order.
export function chatWith({ storm, offers = [], images = [], uploads = [], failures = [] }: State): Chat {
  const markers = [id, ...[...images, ...offers, ...failures].map((m) => m.id)];
  const reply = {
    role: "assistant", content: `Let's see.\n\n${markers.map((m) => `[[img:${m}]]`).join("\n\n")}`, images,
    proposed_images: offers, failed_images: failures,
    brainstorm: { id, idea: "a keeper", edit_of: null, edit_sources: [], steps: [], offer_id: null, description_due: false, ...storm },
  };
  return { id: "c", profile_id: null, messages: [{ role: "user", content: "q", images: uploads }, reply] } as unknown as Chat;
}

export function renderTurn(chat: Chat) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(chatKey("c"), chat);
  return renderWithClient(<LiveTurn />, client);
}

type Reply = (url: string, init?: RequestInit) => Response | Promise<Response>;

// Each POST takes the next reply; a Chat in it also becomes what a refetch returns.
export function show(state: State, ...replies: (State | Reply)[]) {
  stubMatchMedia();
  let server = chatWith(state);
  const fetch = mockFetch((url, init) => {
    if (url === "/api/profiles") return json({ active: "own", profiles: [{ ...ownProfile, image_model: "painter" }] });
    if (!init?.method || init.method === "GET") return json(server);
    const next = replies.shift() ?? {};
    if (typeof next === "function") return next(url, init);
    server = chatWith(next);
    return json(server);
  });
  const view = renderTurn(server);
  return { fetch, ...view, serve: (next: State) => { server = chatWith(next); } };
}

export const posts = (fetch: ReturnType<typeof mockFetch>) =>
  fetch.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => ({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as unknown }));

export const button = (name: string | RegExp) => screen.getByRole("button", { name });
export const card = () => screen.getByRole("region", { name: "Picture brainstorm" });
export const stage = () => card().querySelector('[aria-current="step"]')?.textContent ?? null;
export const reset = () => useProposals.setState({ working: {}, errors: {}, edits: {}, sizes: {}, characters: {}, busy: {} });

export function deferred() {
  let resolve: (response: Response) => void = () => undefined;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { reply: () => promise, resolve };
}
