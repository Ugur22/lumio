// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectVideoMediaType,
  MAX_REFERENCE_VIDEOS,
  MAX_VIDEO_BYTES,
  prepareVideo,
  rejectVideoReason,
  clipLimitsLabel,
  referenceClipLimits,
} from "./videoUploads";

const makeFile = (type: string, name = "clip.mp4", size?: number) => {
  const f = new File(["video-bytes"], name, { type });
  if (size !== undefined) Object.defineProperty(f, "size", { value: size });
  return f;
};

let createObjectURLMock: ReturnType<typeof vi.fn>;
let revokeObjectURLMock: ReturnType<typeof vi.fn>;
const origCreateObjectURL = URL.createObjectURL;
const origRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  createObjectURLMock = vi.fn(() => "blob:ref-1");
  revokeObjectURLMock = vi.fn();
  URL.createObjectURL = createObjectURLMock;
  URL.revokeObjectURL = revokeObjectURLMock;
});

afterEach(() => {
  URL.createObjectURL = origCreateObjectURL;
  URL.revokeObjectURL = origRevokeObjectURL;
  vi.restoreAllMocks();
});

describe("detectVideoMediaType", () => {
  it("recognizes MP4 and MOV by MIME type", () => {
    expect(detectVideoMediaType(makeFile("video/mp4", "a.bin"))).toBe("video/mp4");
    expect(detectVideoMediaType(makeFile("video/quicktime", "a.bin"))).toBe("video/quicktime");
  });

  it("falls back to .mp4 and .mov extensions when MIME is empty or generic", () => {
    expect(detectVideoMediaType(makeFile("", "scene.MP4"))).toBe("video/mp4");
    expect(detectVideoMediaType(makeFile("application/octet-stream", "take.mov"))).toBe("video/quicktime");
  });

  it("rejects non-MP4/MOV files and conflicting MIME types", () => {
    expect(detectVideoMediaType(makeFile("video/x-msvideo", "clip.avi"))).toBeNull();
    expect(detectVideoMediaType(makeFile("image/png", "photo.png"))).toBeNull();
    expect(detectVideoMediaType(makeFile("image/png", "fake.mp4"))).toBeNull();
    expect(detectVideoMediaType(makeFile("", "clip.avi"))).toBeNull();
  });
});

describe("rejectVideoReason", () => {
  it("accepts valid MP4 and MOV clips within limits", () => {
    expect(rejectVideoReason(makeFile("video/mp4", "ref.mp4"), 0)).toBeNull();
    expect(rejectVideoReason(makeFile("video/quicktime", "ref.mov"), MAX_REFERENCE_VIDEOS - 1)).toBeNull();
    expect(rejectVideoReason(makeFile("", "ref.mov"), 2)).toBeNull();
  });

  it("rejects unsupported formats", () => {
    expect(rejectVideoReason(makeFile("video/x-msvideo", "old.avi"), 0)).toContain("old.avi");
    expect(rejectVideoReason(makeFile("image/png", "still.png"), 0)).toContain("still.png");
  });

  it("rejects empty files and files over 100 MB", () => {
    expect(rejectVideoReason(makeFile("video/mp4", "empty.mp4", 0), 0)).toContain("empty");
    expect(rejectVideoReason(makeFile("video/mp4", "huge.mp4", MAX_VIDEO_BYTES + 1), 0)).toContain("100 MB");
  });

  it("rejects once MAX_REFERENCE_VIDEOS are already attached", () => {
    expect(rejectVideoReason(makeFile("video/mp4", "sixth.mp4"), MAX_REFERENCE_VIDEOS)).toContain(
      String(MAX_REFERENCE_VIDEOS),
    );
  });
});

describe("prepareVideo", () => {
  it("creates a VideoAttachment with an object URL preview", async () => {
    const file = makeFile("video/mp4", "harbor.mp4");
    const attachment = await prepareVideo(file);
    expect(createObjectURLMock).toHaveBeenCalledWith(file);
    expect(attachment).toMatchObject({
      file,
      name: "harbor.mp4",
      mediaType: "video/mp4",
      preview: "blob:ref-1",
    });
    expect(attachment.id).toBeTruthy();
  });

  it("throws for unsupported video types", async () => {
    await expect(prepareVideo(makeFile("image/png", "bad.png"))).rejects.toThrow("bad.png");
  });

  it("validates duration when video metadata is available and revokes preview if out of range", async () => {
    createObjectURLMock.mockReturnValue("blob:short");
    const origCreate = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const el = origCreate(tag);
      if (tag === "video") {
        (el as HTMLVideoElement).canPlayType = () => "probably";
        (el as HTMLVideoElement).load = () => undefined;
        Object.defineProperty(el, "duration", { value: 1, configurable: true });
        Object.defineProperty(el, "src", {
          set: () => {
            queueMicrotask(() => el.dispatchEvent(new Event("loadedmetadata")));
          },
          configurable: true,
        });
      }
      return el;
    }) as typeof document.createElement);

    await expect(prepareVideo(makeFile("video/mp4", "too-short.mp4"))).rejects.toThrow("between 2 and 30 seconds");
    expect(revokeObjectURLMock).toHaveBeenCalledWith("blob:short");
  });
});

describe("referenceClipLimits", () => {
  it("allows longer clips with a combined cap on BeatAPI only", () => {
    expect(clipLimitsLabel(referenceClipLimits("modelark"))).toBe("2–30s");
    expect(clipLimitsLabel(referenceClipLimits("beatapi"))).toBe("2–45s each, 45s total");
  });
});
