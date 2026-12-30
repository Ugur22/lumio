// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SendButton } from "./SendButton";

afterEach(cleanup);

describe("SendButton", () => {
  it("renders a muted, flat, non-interactive button with a reason when not ready", () => {
    render(<SendButton disabled={false} ready={false} phone={false} disabledReason="Write a message to send" onStop={vi.fn()} />);
    const btn = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe("Write a message to send");
    expect(btn.className).toContain("bg-[var(--disabled)]");
    expect(btn.className).toContain("text-[var(--on-disabled)]");
    expect(btn.className).toContain("cursor-not-allowed");
    expect(btn.className).toContain("shadow-none");
    expect(btn.querySelector("svg")?.getAttribute("stroke-width")).toBe("1.75");
  });

  it("switches to the elevated accent button with a bolder arrow once ready", () => {
    render(<SendButton disabled={false} ready phone={false} disabledReason="Write a message to send" onStop={vi.fn()} />);
    const btn = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    expect(btn.title).toBe("");
    expect(btn.className).toContain("bg-accent");
    expect(btn.className).toContain("text-on-accent");
    expect(btn.className).toContain("shadow-soft");
    expect(btn.querySelector("svg")?.getAttribute("stroke-width")).toBe("2.2");
  });

  it("renders the stop control while a reply is streaming", async () => {
    const onStop = vi.fn();
    render(<SendButton disabled ready={false} phone={false} onStop={onStop} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
