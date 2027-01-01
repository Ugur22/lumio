import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api";
import { mockFetch } from "../test/helpers";
import { prepareImage } from "./images";
import { prepareStoredImages, storedFailureText } from "./storedImages";

vi.mock("./images", async (original) => ({ ...(await original<typeof import("./images")>()), prepareImage: vi.fn() }));

afterEach(() => vi.unstubAllGlobals());

describe("prepareStoredImages", () => {
  it("hands pictures over in pick order and carries on past a failure", async () => {
    mockFetch(async (url) => {
      if (url.endsWith("/gone")) return new Response("{}", { status: 410 });
      if (url.endsWith("/slow")) await new Promise((r) => setTimeout(r, 20));
      return new Response(url);
    });
    vi.mocked(prepareImage).mockImplementation(async (blob) => ({
      id: await blob.text(),
      preview: "",
      upload: { media_type: "image/jpeg", data: "" },
    }));
    const seen: (string | null)[] = [];
    const errors = await prepareStoredImages(
      ["slow", "gone", "fast"].map((id) => ({ chatId: "c1", id })),
      (a) => seen.push(a?.id ?? null),
    );
    expect(seen).toEqual(["/api/chats/c1/images/slow", null, "/api/chats/c1/images/fast"]);
    expect(storedFailureText(errors)).toBe("That picture is no longer stored.");
  });
});

describe("storedFailureText", () => {
  it("only says gone when all are", () => {
    const gone = new ApiError("x", 404);
    expect(storedFailureText([gone, gone])).toBe("2 pictures are no longer stored.");
    expect(storedFailureText([gone, new Error("offline")])).toContain("Could not load 2 pictures");
  });
});
