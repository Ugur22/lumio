// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { IllustratingBox } from "./IllustratingBox";

afterEach(cleanup);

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
