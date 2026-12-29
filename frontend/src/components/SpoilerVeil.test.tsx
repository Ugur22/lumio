// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpoilers } from "../store/spoilers";
import { json, mockFetch, renderWithClient, stubMatchMedia, stubResizeObserver } from "../test/helpers";
import { AttachedImage } from "./AttachedImage";
import { AttachedVideo } from "./AttachedVideo";
import { ChatMediaContext } from "./ChatMediaContext";
import { Sidebar } from "./Sidebar";
import { SpoilerVeil } from "./SpoilerVeil";

const NEW_IMG = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OLD_IMG = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const NEW_VID = "cccccccccccccccccccccccccccccccc";

beforeEach(() => {
  localStorage.clear();
  stubMatchMedia();
  stubResizeObserver();
  useSpoilers.getState().reset(true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSpoilers.getState().reset(true);
});

describe("SpoilerVeil", () => {
  it("veils newly generated images until tapped once, then lets the second click open full view", async () => {
    const user = userEvent.setup();
    const openMedia = vi.fn();
    useSpoilers.getState().veilIds([NEW_IMG]);

    render(
      <ChatMediaContext.Provider value={{ openMedia, openGallery: vi.fn() }}>
        <AttachedImage url={`/api/chats/c1/images/${NEW_IMG}`} label="Illustration 1" mediaId={NEW_IMG} />
      </ChatMediaContext.Provider>,
    );

    const revealBtn = screen.getByRole("button", { name: "Reveal hidden image" });
    await user.click(revealBtn);
    expect(openMedia).not.toHaveBeenCalled();

    await waitFor(
      () => {
        expect(screen.queryByRole("button", { name: "Reveal hidden image" })).toBeNull();
        expect(useSpoilers.getState().veiled[NEW_IMG]).toBeUndefined();
      },
      { timeout: 1500 },
    );

    await user.click(screen.getByRole("button", { name: "View illustration 1 full size" }));
    expect(openMedia).toHaveBeenCalledWith(NEW_IMG, expect.any(Function));
  });

  it("does not veil older images that were not marked as new", () => {
    render(<AttachedImage url={`/api/chats/c1/images/${OLD_IMG}`} label="Illustration 1" mediaId={OLD_IMG} />);
    expect(screen.queryByRole("button", { name: "Reveal hidden image" })).toBeNull();
  });

  it("veils newly generated videos and reveals them on tap", async () => {
    const user = userEvent.setup();
    useSpoilers.getState().veilIds([NEW_VID]);

    render(
      <AttachedVideo
        video={{ id: NEW_VID, url: `/api/chats/c1/videos/${NEW_VID}`, prompt: "Waves", ratio: "16:9" }}
        label="Video 1"
      />,
    );

    const revealBtn = screen.getByRole("button", { name: "Reveal hidden video" });
    await user.click(revealBtn);

    await waitFor(
      () => {
        expect(screen.queryByRole("button", { name: "Reveal hidden video" })).toBeNull();
        expect(useSpoilers.getState().veiled[NEW_VID]).toBeUndefined();
      },
      { timeout: 1500 },
    );
  });

  it("lets users toggle Blur new media off and on from the sidebar", async () => {
    const user = userEvent.setup();
    useSpoilers.getState().veilIds([NEW_IMG]);

    mockFetch(() => json({ images: 0, videos: 0 }));
    renderWithClient(
      <>
        <Sidebar
          chats={[]}
          currentId={null}
          open={false}
          theme="light"
          onNew={vi.fn()}
          onOpen={vi.fn()}
          onRename={vi.fn()}
          onDelete={vi.fn()}
          onToggleTheme={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenChange={vi.fn()}
        />
        <AttachedImage url={`/api/chats/c1/images/${NEW_IMG}`} label="Illustration 1" mediaId={NEW_IMG} />
      </>,
    );

    const toggle = screen.getByRole("switch", { name: "Blur new media" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: "Reveal hidden image" })).toBeTruthy();

    await user.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "Reveal hidden image" })).toBeNull();
  });

  it("reveals progressively as the slider moves left to right and unlocks at the right end", async () => {
    const user = userEvent.setup();
    const openMedia = vi.fn();
    useSpoilers.getState().veilIds([NEW_IMG]);

    render(
      <ChatMediaContext.Provider value={{ openMedia, openGallery: vi.fn() }}>
        <AttachedImage url={`/api/chats/c1/images/${NEW_IMG}`} label="Illustration 1" mediaId={NEW_IMG} />
      </ChatMediaContext.Provider>,
    );

    const slider = screen.getByRole("slider", { name: "Slide to reveal hidden image" });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");

    // Mock geometry so drag math maps 0..180px cleanly across the track (220 - 32 - 8 = 180).
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 220,
      bottom: 40,
      width: 220,
      height: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Partial drag to 50% updates aria-valuenow and clips the veil without unlocking yet.
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, pointerType: "mouse", clientX: 20 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 110 });
    expect(slider.getAttribute("aria-valuenow")).toBe("50");
    expect(useSpoilers.getState().veiled[NEW_IMG]).toBe(true);

    // Releasing partway keeps the image veiled.
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 110 });
    expect(useSpoilers.getState().veiled[NEW_IMG]).toBe(true);

    // Sliding all the way from left to right unlocks the image permanently.
    fireEvent.pointerDown(slider, { pointerId: 2, button: 0, pointerType: "mouse", clientX: 20 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 200 });
    expect(slider.getAttribute("aria-valuenow")).toBe("100");
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 200 });

    await waitFor(
      () => {
        expect(screen.queryByRole("slider", { name: "Slide to reveal hidden image" })).toBeNull();
        expect(useSpoilers.getState().veiled[NEW_IMG]).toBeUndefined();
      },
      { timeout: 1500 },
    );

    expect(openMedia).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "View illustration 1 full size" }));
    expect(openMedia).toHaveBeenCalledWith(NEW_IMG, expect.any(Function));
  });

  it("supports keyboard stepping and End key on the reveal slider", async () => {
    useSpoilers.getState().veilIds([NEW_VID]);

    render(
      <AttachedVideo
        video={{ id: NEW_VID, url: `/api/chats/c1/videos/${NEW_VID}`, prompt: "Waves", ratio: "16:9" }}
        label="Video 1"
      />,
    );

    const slider = screen.getByRole("slider", { name: "Slide to reveal hidden video" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.getAttribute("aria-valuenow")).toBe("10");
    fireEvent.keyDown(slider, { key: "PageUp" });
    expect(slider.getAttribute("aria-valuenow")).toBe("35");
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuenow")).toBe("25");

    fireEvent.keyDown(slider, { key: "End" });
    await waitFor(
      () => {
        expect(screen.queryByRole("slider", { name: "Slide to reveal hidden video" })).toBeNull();
        expect(useSpoilers.getState().veiled[NEW_VID]).toBeUndefined();
      },
      { timeout: 1500 },
    );
  });

  it("supports sliding right-to-left from the right handle and dynamic anchoring from the middle", async () => {
    useSpoilers.getState().veilIds([NEW_IMG]);

    render(
      <AttachedImage url={`/api/chats/c1/images/${NEW_IMG}`} label="Illustration 1" mediaId={NEW_IMG} />,
    );

    const slider = screen.getByRole("slider", { name: "Slide to reveal hidden image" });
    // 236 - 32 - 8 = 196 full travel; leftOriginX = 20, rightOriginX = 216, middle = 118.
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 236,
      bottom: 40,
      width: 236,
      height: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Touch in the middle and slide leftward: dynamically anchors RTL from initial touch point.
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, pointerType: "mouse", clientX: 118 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 69 });
    expect(slider.getAttribute("data-wipe-direction")).toBe("rtl");
    expect(slider.getAttribute("aria-valuenow")).toBe("50");
    expect(useSpoilers.getState().veiled[NEW_IMG]).toBe(true);
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 69 });

    // Grab the right handle and slide all the way left to reveal permanently.
    fireEvent.pointerDown(slider, { pointerId: 2, button: 0, pointerType: "mouse", clientX: 216 });
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 118 });
    expect(slider.getAttribute("data-wipe-direction")).toBe("rtl");
    expect(slider.getAttribute("aria-valuenow")).toBe("50");
    fireEvent.pointerMove(slider, { pointerId: 2, clientX: 20 });
    expect(slider.getAttribute("aria-valuenow")).toBe("100");
    fireEvent.pointerUp(slider, { pointerId: 2, clientX: 20 });

    await waitFor(
      () => {
        expect(screen.queryByRole("slider", { name: "Slide to reveal hidden image" })).toBeNull();
        expect(useSpoilers.getState().veiled[NEW_IMG]).toBeUndefined();
      },
      { timeout: 1500 },
    );
  });

  it("steps right-to-left when ArrowLeft is pressed from 0%", () => {
    useSpoilers.getState().veilIds([NEW_IMG]);

    render(
      <AttachedImage url={`/api/chats/c1/images/${NEW_IMG}`} label="Illustration 1" mediaId={NEW_IMG} />,
    );

    const slider = screen.getByRole("slider", { name: "Slide to reveal hidden image" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("data-wipe-direction")).toBe("rtl");
    expect(slider.getAttribute("aria-valuenow")).toBe("10");
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
  });

  it.each(["ArrowRight", "ArrowLeft"])("uncovers the picture from the top down with %s", (key) => {
    useSpoilers.getState().veilIds([NEW_IMG]);
    const { container } = render(
      <AttachedImage url={`/api/chats/c1/images/${NEW_IMG}`} label="Illustration 1" mediaId={NEW_IMG} />,
    );

    fireEvent.keyDown(screen.getByRole("slider", { name: "Slide to reveal hidden image" }), { key });
    const cover = container.querySelector<HTMLElement>(".backdrop-blur-2xl");
    expect(cover?.style.clipPath).toMatch(/^inset\(10% 0/);
  });

  it("omits the horizontal slider in compact gallery tiles", () => {
    useSpoilers.getState().veilIds([NEW_IMG]);

    render(
      <SpoilerVeil mediaId={NEW_IMG} kind="image" compact>
        <img src="/thumb.png" alt="Thumb" />
      </SpoilerVeil>,
    );

    expect(screen.getByRole("button", { name: "Reveal hidden image" })).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
  });
});
