// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrialStatus } from "../types";
import { stubResizeObserver } from "../test/helpers";
import { createRef } from "react";
import { Composer, type ComposerHandle } from "./Composer";

function stubViewport(phone: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === "(max-width: 720px)",
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  stubViewport(false);
  stubResizeObserver();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ui = (vision: boolean, canIllustrate?: boolean) => (
  <Composer
    disabled={false}
    vision={vision}
    canIllustrate={canIllustrate}
    providerName="Dolphin"
    onSend={() => undefined}
    onStop={() => undefined}
  />
);
const html = (vision: boolean, canIllustrate?: boolean) => render(ui(vision, canIllustrate)).container.innerHTML;

describe("Composer image button", () => {
  it("is usable on a vision provider", async () => {
    const user = userEvent.setup();
    const { container } = render(ui(true));
    expect(container.innerHTML).toContain("Paste or drop images");
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    expect(screen.getByRole("button", { name: "Attach images" }).getAttribute("aria-disabled")).toBe("false");
  });

  it("stays visible but disabled, and says why, on a text-only provider", async () => {
    const user = userEvent.setup();
    const { container } = render(ui(false));
    expect(container.innerHTML).not.toContain("Paste or drop images");
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    const btn = screen.getByRole("button", { name: "Attach images" });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.textContent).toContain("Dolphin can't read images");
  });
});

describe("Composer Illustrate toggle", () => {
  it("appears in the + menu when the provider has an image model and shows an active chip once toggled", async () => {
    const user = userEvent.setup();
    render(ui(false, true));
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    const btn = screen.getByRole("button", { name: "Illustrate the reply" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    await user.click(btn);
    expect(screen.getByRole("button", { name: "Turn off illustrate" })).toBeTruthy();
  });

  it("is absent otherwise", async () => {
    const user = userEvent.setup();
    render(ui(true, false));
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    expect(screen.queryByRole("button", { name: "Illustrate the reply" })).toBeNull();
  });
});

describe("Composer + menu on desktop", () => {
  it("keeps the toolbar uncluttered and lets the user toggle modes with removable active chips", async () => {
    const user = userEvent.setup();
    render(ui(true, true));
    expect(screen.getByRole("button", { name: "Add to message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Turn off web search" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add to message" }));
    await user.click(screen.getByRole("button", { name: "Search the web" }));
    const chip = screen.getByRole("button", { name: "Turn off web search" });
    expect(chip.textContent).toContain("Web");
    await user.click(chip);
    expect(screen.queryByRole("button", { name: "Turn off web search" })).toBeNull();
  });
});

describe("Composer on a phone", () => {
  beforeEach(() => stubViewport(true));

  it("replaces the tool row with one + button, without tooltips", () => {
    const out = html(true, true);
    expect(screen.getByRole("button", { name: "Add to message" })).toBeTruthy();
    expect(out).not.toContain('role="tooltip"');
    expect(screen.queryByRole("button", { name: "Search the web" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Attach images" })).toBeNull();
  });

  it("uses a 16px textarea so iOS does not zoom on focus", () => {
    html(true);
    expect(screen.getByLabelText("Message").className).toContain("text-[16px]");
  });

  it("opens a sheet with labelled rows, and Illustrate only when available", async () => {
    const { rerender } = render(ui(true, true));
    await userEvent.setup().click(screen.getByRole("button", { name: "Add to message" }));
    const sheet = await screen.findByRole("dialog", { name: "Add to message" });
    expect(within(sheet).getByRole("button", { name: /Attach images/ })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: /Search the web/ }).getAttribute("aria-pressed")).toBe("false");
    expect(within(sheet).getByRole("button", { name: /Illustrate the reply/ })).toBeTruthy();
    rerender(ui(true, false));
    expect(within(sheet).queryByRole("button", { name: /Illustrate the reply/ })).toBeNull();
  });

  it("toggles web from the sheet and shows a chip that removes it", async () => {
    const user = userEvent.setup();
    render(ui(true));
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    const sheet = await screen.findByRole("dialog");
    await user.click(within(sheet).getByRole("button", { name: /Search the web/ }));
    expect(within(sheet).getByRole("button", { name: /Search the web/ }).getAttribute("aria-pressed")).toBe("true");
    await user.keyboard("{Escape}");
    const chip = await screen.findByRole("button", { name: "Turn off web search" });
    expect(chip.textContent).toContain("Web on");
    await user.click(chip);
    expect(screen.queryByRole("button", { name: "Turn off web search" })).toBeNull();
  });

  it("explains why attaching is unavailable and does not open the picker", async () => {
    const user = userEvent.setup();
    render(ui(false));
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    const sheet = await screen.findByRole("dialog");
    const row = within(sheet).getByRole("button", { name: /Attach images/ });
    expect(row.getAttribute("aria-disabled")).toBe("true");
    expect(sheet.textContent).toContain("Dolphin can't read images");
    await user.click(row);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("explains each sheet row on one line and shows the provider name", async () => {
    const user = userEvent.setup();
    render(ui(true, true));
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    const sheet = await screen.findByRole("dialog");
    expect(sheet.textContent).toContain("Up to 6. Dolphin can read them.");
    expect(sheet.textContent).toContain("Looks it up first, then answers.");
    expect(sheet.textContent).toContain("Adds pictures until you turn it off.");
  });

  it("does not animate the card border or shadow on focus", () => {
    const { container } = render(ui(true));
    expect(container.innerHTML).not.toContain("transition-[border-color,box-shadow]");
  });

  it("exposes enableWeb and openPicker on the handle", async () => {
    const ref = createRef<ComposerHandle>();
    const { rerender } = render(<Composer ref={ref} disabled={false} vision providerName="Dolphin" onSend={() => undefined} onStop={() => undefined} />);
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
    act(() => ref.current?.openPicker());
    expect(click).toHaveBeenCalledTimes(1);
    act(() => ref.current?.enableWeb());
    expect(await screen.findByRole("button", { name: "Turn off web search" })).toBeTruthy();
    rerender(<Composer ref={ref} disabled={false} vision={false} providerName="Dolphin" onSend={() => undefined} onStop={() => undefined} />);
    act(() => ref.current?.openPicker());
    expect(click).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status").textContent).toContain("Dolphin can't read images");
    click.mockRestore();
  });
});

describe("Composer free trial", () => {
  const trial = (remaining: number, over: Partial<TrialStatus> = {}): TrialStatus => ({ enrolled: true, limit: 5, used: 5 - remaining, remaining, ended: false, ...over });
  const managedUi = (t: TrialStatus | undefined, extra: { onSend?: () => void; onAddProvider?: () => void } = {}) => (
    <Composer
      disabled={false}
      vision={false}
      canIllustrate
      managed
      trial={t}
      providerName="Free trial"
      onAddProvider={extra.onAddProvider}
      onSend={extra.onSend ?? (() => undefined)}
      onStop={() => undefined}
    />
  );

  it("shows how many free messages are left, from the server's limit", () => {
    render(managedUi({ ...trial(3), limit: 8 }));
    expect(screen.getByRole("status").textContent).toBe("3 of 8 free messages left");
  });

  it("words the last message differently", () => {
    render(managedUi(trial(1)));
    expect(screen.getByRole("status").textContent).toBe("Last free message");
  });

  it("shows no chip for a provider of the user's own", () => {
    render(<Composer disabled={false} vision providerName="Mine" trial={trial(3)} onSend={() => undefined} onStop={() => undefined} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("hides image attach, illustrate and web search on the trial, on desktop", () => {
    render(managedUi(trial(3)));
    expect(screen.queryByLabelText("Attach images")).toBeNull();
    expect(screen.queryByLabelText("Illustrate the reply")).toBeNull();
    expect(screen.queryByLabelText("Search the web")).toBeNull();
    expect(screen.getByLabelText("Message")).toBeTruthy();
  });

  it("hides the add-to-message sheet on a phone", () => {
    stubViewport(true);
    render(managedUi(trial(3)));
    expect(screen.queryByLabelText("Add to message")).toBeNull();
  });

  it("sends without web or illustrate even after they were on for another provider", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const view = render(
      <Composer disabled={false} vision canIllustrate providerName="Mine" onSend={onSend} onStop={() => undefined} />,
    );
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    await user.click(screen.getByLabelText("Search the web"));
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    await user.click(screen.getByLabelText("Illustrate the reply"));
    view.rerender(managedUi(trial(3), { onSend }));
    await user.type(screen.getByLabelText("Message"), "hello{Enter}");
    expect(onSend).toHaveBeenCalledWith("hello", [], false, false);
  });

  it("disables send once the trial has ended and points at Providers", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onAddProvider = vi.fn();
    render(managedUi(trial(0, { ended: true }), { onSend, onAddProvider }));
    expect(screen.getByRole("status").textContent).toContain("Your free trial has ended. Add your own provider to continue.");
    await user.type(screen.getByLabelText("Message"), "hello{Enter}");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Open Providers" }));
    expect(onAddProvider).toHaveBeenCalledTimes(1);
  });

  it("keeps sending enabled while messages remain", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(managedUi(trial(1), { onSend }));
    await user.type(screen.getByLabelText("Message"), "hi{Enter}");
    expect(onSend).toHaveBeenCalledTimes(1);
  });
});
