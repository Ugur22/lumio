// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { IllustratingBox } from "./IllustratingBox";
import { ReplyBody } from "./ReplyBody";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const scene = () => document.querySelector("[data-scene]")!;

// React listens for the prefixed name here, because jsdom has no AnimationEvent; browsers send the plain one.
const animationEnd = (el: Element) => ["animationend", "webkitAnimationEnd"].forEach((name) => fireEvent(el, new Event(name, { bubbles: true })));

it("starts the next drawing when one has ended, and not when a single line has", () => {
  render(<IllustratingBox ratio="1024 / 1792" />);
  const seen = [scene().getAttribute("data-scene")];
  animationEnd(scene().querySelector(".scene-line")!);
  expect(scene().getAttribute("data-scene")).toBe(seen[0]);
  for (let i = 0; i < 3; i++) {
    animationEnd(scene());
    seen.push(scene().getAttribute("data-scene"));
  }
  expect(seen).toEqual(["mountains", "boat", "lighthouse", "mountains"]);
});

it("announces only what is happening, not the seconds or the drawing", () => {
  render(<IllustratingBox />);
  const box = screen.getByRole("status", { name: "Illustrating" });
  expect([...box.children].every((child) => child.getAttribute("aria-hidden") === "true")).toBe(true);
  expect(box.textContent).toContain("0 s");
});

it("uses the filming scene and calm elapsed milestones for video generation", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));
  render(<IllustratingBox kind="video" ratio="16 / 9" meta="Seedance 2.6 · 720p · 5s" />);

  const box = screen.getByRole("status", { name: "Generating video" });
  expect(document.querySelector("[data-filming-scene]")).toBeTruthy();
  expect(document.querySelector("[data-scene]")).toBeNull();
  expect(box.textContent).toContain("Setting up the shot");
  expect(box.textContent).toContain("Seedance 2.6 · 720p · 5s");
  expect(box.textContent).toContain("0 s");

  act(() => {
    vi.advanceTimersByTime(15_000);
  });
  expect(box.textContent).toContain("Rendering frames");
  expect(box.textContent).toContain("15 s");

  act(() => {
    vi.advanceTimersByTime(50_000);
  });
  expect(box.textContent).toContain("Refining motion");
  expect(box.textContent).toContain("1m 05s");
});

it("shows the source preview while animating or editing, and falls back if the image fails", () => {
  render(<IllustratingBox kind="video" label="Animating image" sourceUrl="/api/chats/c/images/src1" />);
  const preview = document.querySelector("[data-source-preview='video']")!;
  expect(preview).toBeTruthy();
  expect(document.querySelector("[data-filming-scene]")).toBeNull();

  const img = preview.querySelector("img")!;
  fireEvent.error(img);
  expect(document.querySelector("[data-source-preview]")).toBeNull();
  expect(document.querySelector("[data-filming-scene]")).toBeTruthy();
});

it("only runs the reveal animation on media that arrives after mount, not chat history", () => {
  const historyId = "a".repeat(32);
  const arrivedId = "b".repeat(32);
  const { rerender } = render(
    <ReplyBody
      content={`[[img:${historyId}]]`}
      illustrations={[{ id: historyId, url: `/api/chats/c/images/${historyId}`, prompt: "old" }]}
    />,
  );
  expect(document.querySelector(`[data-media-id="${historyId}"]`)?.className).not.toContain("media-reveal");

  rerender(
    <ReplyBody
      content={`[[img:${historyId}]]\n\n[[img:${arrivedId}]]`}
      illustrations={[
        { id: historyId, url: `/api/chats/c/images/${historyId}`, prompt: "old" },
        { id: arrivedId, url: `/api/chats/c/images/${arrivedId}`, prompt: "new" },
      ]}
    />,
  );
  expect(document.querySelector(`[data-media-id="${historyId}"]`)?.className).not.toContain("media-reveal");
  expect(document.querySelector(`[data-media-id="${arrivedId}"]`)?.className).toContain("media-reveal");
});
