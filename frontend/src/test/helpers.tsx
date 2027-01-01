import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { MODELARK_MODEL } from "../lib/providers";
import { HAPPYWAN_MODEL, SEEDANCE_FLASH_MODEL } from "../lib/videos";
import { useSession } from "../store/session";
import type { Profile } from "../types";

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

export const noContent = () => new Response(null, { status: 204 });

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

export function mockFetch(handler: Handler) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(handler(String(input), init)));
  vi.stubGlobal("fetch", fn);
  return fn;
}

// jsdom has no matchMedia; useTheme and the sidebar ask for it.
export function stubMatchMedia(phone = false) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === "(max-width: 720px)",
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

// Headless UI's menus and dialogs observe their size.
export function stubResizeObserver() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

export const resetSession = () => useSession.setState({ status: "pending", user: null, notice: null, flash: null });

export function renderWithClient(ui: ReactElement, client = new QueryClient()) {
  return { client, ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}

export const alice = { id: "u1", username: "alice", is_admin: false };
export const localUser = { id: "local", username: "local", is_admin: true };

export const ownProfile = {
  id: "own",
  name: "Groq",
  base_url: "https://api.groq.com/openai/v1",
  model: "llama",
  needs_key: true,
  configured: true,
  last4: "wxyz",
  source: "keychain",
  key_store: "keychain",
  vision: false,
  image_model: null,
  image_only: false,
  video_only: false,
  video_provider: "none",
  video_model: null,
  video_resolution: "720p",
  video_ratio: "16:9",
  video_duration: 5,
  video_audio: true,
  video_key_profile: "",
  video_workspace: "",
  image_provider: "profile",
  profile_image_model: null,
  modelark_configured: false,
  alibaba_configured: false,
  beatapi_configured: false,
  image_size: "1024x1024",
  image_budget: 0,
  image_confirm: true,
  image_on_request: false,
  image_key_profile: "",
  scene_writer: "",
  scene_writer_model: "",
  image_moderation: "low",
  image_warning: null,
  context_window: null,
  managed: false,
} satisfies Profile;
export const seedreamProfile = { ...ownProfile, id: "s", name: "Seedream 5.5", base_url: "https://ark.example/v3", model: MODELARK_MODEL, image_model: MODELARK_MODEL,
  image_only: true, image_provider: "modelark", modelark_configured: true, last4: "1234" } satisfies Profile;
export const seedanceProfile = { ...ownProfile, id: "v", name: "Seedance 2.6", base_url: "https://ark.example/v3", model: SEEDANCE_FLASH_MODEL,
  video_only: true, video_provider: "modelark", video_model: SEEDANCE_FLASH_MODEL, modelark_configured: true, last4: "5678" } satisfies Profile;
export const happywanProfile = { ...ownProfile, id: "hw", name: "HappyWan", base_url: "https://ws-eu1.eu-central-1.maas.aliyuncs.com", model: HAPPYWAN_MODEL,
  video_only: true, video_provider: "alibaba", video_model: HAPPYWAN_MODEL, video_workspace: "ws-eu1", alibaba_configured: true, last4: "4321" } satisfies Profile;

export const beatapiProfile = { ...ownProfile, id: "ba", name: "BeatAPI HappyWan", base_url: "https://api.beatapi.io", model: HAPPYWAN_MODEL,
  video_only: true, video_provider: "beatapi", video_model: HAPPYWAN_MODEL, beatapi_configured: true, last4: "beat" } satisfies Profile;

export function bodyOf(fn: ReturnType<typeof mockFetch>, path: string): Record<string, unknown> | undefined {
  const call = fn.mock.calls.find(([url]) => String(url) === path);
  const body = call?.[1]?.body;
  return typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : undefined;
}

export const modelsRefreshed = () => screen.findByText(/^Connected\./, {}, { timeout: 5000 });
