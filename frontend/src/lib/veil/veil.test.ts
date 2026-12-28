import { describe, expect, it } from "vitest";
import { blurLevels, paintCover, thawAt, veilShape } from "./blur";
import { isBlank, pictureBox, revealSeconds } from "./scene";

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
