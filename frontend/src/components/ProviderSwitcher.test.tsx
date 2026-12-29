// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { json, mockFetch, renderWithClient, seedreamProfile, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import { Composer } from "./Composer";
import { ProviderSwitcher } from "./ProviderSwitcher";

const alpha = {
  id: "a",
  name: "OpenRouter",
  model: "claude-sonnet-4",
  managed: false,
  image_only: false,
  video_only: false,
  vision: true,
};

function stubViewport(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === "(max-width: 720px)",
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  stubMatchMedia();
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ProviderSwitcher unified composer picker", () => {
  it("opens one popover with provider pills and models, flipping direction by placement", async () => {
    const user = userEvent.setup();
    let active = "a";
    const fetch = mockFetch((url, init) => {
      if (url === "/api/profiles" && !init?.method) return json({ active, profiles: [alpha, seedreamProfile] });
      if (url === "/api/profiles/s/activate" && init?.method === "POST") {
        active = "s";
        return json({ active, profiles: [alpha, seedreamProfile] });
      }
      if (url === "/api/profiles/models" && init?.method === "POST") return json({ models: ["claude-sonnet-4", "gpt-5"], context_windows: null, prices: null });
      return json({});
    });

    const onPendingModel = vi.fn();
    renderWithClient(
      <ProviderSwitcher chatId={null} pendingModel={null} onPendingModel={onPendingModel} onManage={() => undefined} placement="down" />,
    );

    const trigger = await screen.findByRole("button", { name: /Provider and model: OpenRouter, claude-sonnet-4/ });
    expect(trigger.textContent).toBe("claude-sonnet-4");
    expect(trigger.getAttribute("title")).toBe("Choose the model for this chat");
    await user.click(trigger);

    const providerGroup = await screen.findByRole("group", { name: "Provider for new chats" });
    expect(providerGroup.closest("[data-open]")?.className).toContain("top-full");
    expect(await screen.findByRole("option", { name: "gpt-5" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Seedream 5.5" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/profiles/s/activate", expect.objectContaining({ method: "POST" })));
    expect(onPendingModel).toHaveBeenCalledWith(null);
    expect(await screen.findByText(/Each message becomes a picture/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Provider and model: Seedream 5\.5, Images only/ }).textContent).toBe("Seedream 5.5");
  });

  it("opens upward by default when docked in an active chat", async () => {
    const user = userEvent.setup();
    mockFetch((url) => {
      if (url === "/api/profiles") return json({ active: "a", profiles: [alpha] });
      if (url === "/api/chats/c1") return json({ id: "c1", profile_id: "a", model: null, messages: [] });
      if (url === "/api/profiles/models") return json({ models: ["claude-sonnet-4"], context_windows: null, prices: null });
      return json({});
    });

    renderWithClient(<ProviderSwitcher chatId="c1" pendingModel={null} onPendingModel={() => undefined} onManage={() => undefined} />);
    const trigger = await screen.findByRole("button", { name: /Provider and model: OpenRouter, claude-sonnet-4/ });
    await user.click(trigger);

    const input = await screen.findByLabelText("Search or type a model ID");
    expect(input.closest("[data-open]")?.className).toContain("bottom-full");
  });

  it("renders inside Composer on desktop and above the pill on phones", () => {
    const switcher = <button type="button">Switch model</button>;
    const { rerender } = renderWithClient(
      <Composer disabled={false} vision providerName="OpenRouter" modelSwitcher={switcher} onSend={() => undefined} onStop={() => undefined} />,
    );
    expect(screen.getByRole("button", { name: "Switch model" })).toBeTruthy();

    stubViewport(true);
    rerender(
      <Composer disabled={false} vision providerName="OpenRouter" modelSwitcher={switcher} onSend={() => undefined} onStop={() => undefined} />,
    );
    expect(screen.getByRole("button", { name: "Switch model" })).toBeTruthy();
  });
});
