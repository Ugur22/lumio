// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaCaption } from "./MediaCaption";

const LONG = "A long prompt about a beach. ".repeat(40).trim();

function Caption({ prompt }: { prompt: string }) {
  const [expanded, setExpanded] = useState(false);
  return <MediaCaption prompt={prompt} meta="Photo · 2:3" expanded={expanded} onExpandedChange={setExpanded} />;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MediaCaption", () => {
  it("offers no toggle when the prompt fits", () => {
    render(<Caption prompt="A pier at dawn" />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens a long prompt in a focused scroll area and returns focus when closed", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
    render(<Caption prompt={LONG} />);

    await user.click(screen.getByRole("button", { name: "Show full prompt" }));
    const panel = screen.getByRole("region", { name: "Full prompt" });
    expect(panel.textContent).toContain(LONG);
    expect(document.activeElement).toBe(panel);

    await user.click(screen.getByRole("button", { name: "Show less of the prompt" }));
    expect(screen.queryByRole("region")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show full prompt" }));
  });
});
