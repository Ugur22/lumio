import { describe, expect, it } from "vitest";
import { createSilenceDetector, type Verdict } from "./silence";

// Plays [volume, milliseconds] parts at the real pace and says when, and how, the recording would stop.
function play(...parts: [number, number][]): { verdict: Verdict; at: number } {
  const detect = createSilenceDetector();
  let now = 0;
  for (const [level, ms] of parts) {
    for (const end = now + ms; now < end; now += 100) {
      const verdict = detect(level, now);
      if (verdict !== "listening") return { verdict, at: now };
    }
  }
  return { verdict: "listening", at: now };
}

const words = (level: number, room: number, times: number) => Array.from({ length: times }, (): [number, number][] => [[level, 400], [room, 200]]).flat();

describe("silence detector", () => {
  it("finishes about two seconds after the last word", () => {
    const { verdict, at } = play([0.002, 500], ...words(0.1, 0.002, 5), [0.002, 5000]);
    expect(verdict).toBe("finished");
    expect(at).toBeGreaterThanOrEqual(5000);
    expect(at).toBeLessThanOrEqual(5500);
  });

  it("keeps listening through a short pause", () => {
    expect(play(...words(0.1, 0.002, 3), [0.002, 1500], ...words(0.1, 0.002, 3)).verdict).toBe("listening");
  });

  it("hears someone who talks from the first moment", () => {
    expect(play([0.1, 3000], [0.002, 5000]).verdict).toBe("finished");
  });

  it("keeps listening through a long stretch of talking", () => {
    expect(play(...words(0.1, 0.002, 200)).verdict).toBe("listening");
  });

  it("tells speech from a steady fan", () => {
    expect(play([0.012, 1000], ...words(0.1, 0.012, 5), [0.012, 5000]).verdict).toBe("finished");
  });

  it("gives up after eight seconds without speech, whatever the click sounded like", () => {
    expect(play([0.2, 100], [0.002, 20_000])).toEqual({ verdict: "nothing", at: 8000 });
  });

  it("does not count time it could not listen", () => {
    const detect = createSilenceDetector();
    detect(0.1, 0);
    detect(0.1, 100);
    expect(detect(0.002, 10_000)).toBe("listening");
  });
});
