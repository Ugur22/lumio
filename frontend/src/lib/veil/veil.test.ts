import { describe, expect, it } from "vitest";
import { blurLevels, paintCover, thawAt, veilShape } from "./blur";
import { isBlank, pictureBox, revealSeconds } from "./scene";
import {
  isSpringSettled,
  projectProgress,
  shouldCommitReveal,
  SLIDER_SPRING,
  stepSpring,
  VelocityTracker,
} from "./slider";

describe("veil", () => {
  it("is a window: open in the middle and full in the corners", () => {
    expect(veilShape(0, 0)).toBe(0);
    expect(veilShape(1, 1)).toBeGreaterThan(0.95);
  });

  it("takes longer to reveal from a corner than from the middle", () => {
    expect(revealSeconds(400, 300, 200, 150)).toBeCloseTo(0.7);
    expect(revealSeconds(400, 300, 0, 0)).toBeCloseTo(1.2);
    expect(revealSeconds(0, 0, 0, 0)).toBe(0.7);
  });

  it("covers only the picture, not the letterbox bars", () => {
    const element = { left: 10, top: 0, width: 500, height: 300 };
    expect(pictureBox(element, 100, 100, "contain")).toEqual({ left: 110, top: 0, width: 300, height: 300 });
    expect(pictureBox(element, 100, 100, "cover")).toEqual(element);
  });

  it("tells a video without a frame yet from a dark picture", () => {
    expect(isBlank(new Uint8ClampedArray([0, 0, 0, 0, 2, 1, 0, 255]))).toBe(true);
    expect(isBlank(new Uint8ClampedArray([0, 0, 0, 255, 30, 20, 10, 255]))).toBe(false);
  });

  it("hides every pixel while covered and none once the thaw has passed", () => {
    const [width, height] = [40, 24];
    const pixels = new Uint8ClampedArray(width * height * 4).map((_, i) => (i % 4 === 3 || i % 8 < 4 ? 255 : 0));
    const levels = blurLevels(pixels, width, height);
    const out = new Uint8ClampedArray(pixels.length);
    const alphas = () => out.filter((_, i) => i % 4 === 3);

    paintCover(levels, out, () => 0);
    expect(alphas().every((a) => a === 255)).toBe(true);
    paintCover(levels, out, (x, y) => thawAt(Math.hypot(x, y), 0, 0.2));
    expect(alphas().every((a) => a === 255)).toBe(true);
    paintCover(levels, out, (x, y) => thawAt(Math.hypot(x, y), 2, 0.2));
    expect(alphas().every((a) => a === 0)).toBe(true);
  });
});

describe("veil slider physics", () => {
  it("projects momentum in the direction of travel", () => {
    expect(projectProgress(0.5, 0)).toBeCloseTo(0.5);
    expect(projectProgress(0.5, 2.0)).toBeGreaterThan(0.85);
    expect(projectProgress(0.5, -2.0)).toBeLessThan(0.15);
  });

  it("commits past threshold or on a rightward flick, and cancels on pullback", () => {
    expect(shouldCommitReveal(0.85, 0)).toBe(true);
    expect(shouldCommitReveal(0.5, 0)).toBe(false);
    expect(shouldCommitReveal(0.55, 2.0)).toBe(true);
    expect(shouldCommitReveal(0.85, -1.5)).toBe(false);
    expect(shouldCommitReveal(0.99, 0)).toBe(true);
  });

  it("converges critically damped spring to target without overshooting", () => {
    let state = { value: 0.5, velocity: 0 };
    for (let i = 0; i < 60; i++) {
      state = stepSpring(state, 0, 1 / 60, SLIDER_SPRING);
      expect(state.value).toBeGreaterThanOrEqual(-0.001);
    }
    expect(isSpringSettled(state, 0)).toBe(true);
  });

  it("tracks recent velocity and decays to zero after pausing", () => {
    const tracker = new VelocityTracker();
    tracker.reset(0, 0);
    tracker.push(0.25, 50);
    tracker.push(0.5, 100);
    expect(tracker.velocity(110)).toBeCloseTo(5, 1);
    expect(tracker.velocity(300)).toBe(0);
  });
});
