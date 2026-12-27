// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSpoilers } from "../store/spoilers";
import { stubMatchMedia, stubResizeObserver } from "../test/helpers";
import { AttachedImage } from "./AttachedImage";
import { AttachedVideo } from "./AttachedVideo";
import { ChatMediaContext } from "./ChatMediaContext";
import { Sidebar } from "./Sidebar";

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

    render(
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
});
