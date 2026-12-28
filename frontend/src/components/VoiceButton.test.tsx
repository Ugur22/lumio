// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { canTranscribe } from "../lib/providers";
import { stubResizeObserver } from "../test/helpers";
import type { ProfileList } from "../types";
import { Composer } from "./Composer";

const stopTrack = vi.fn();
const getUserMedia = vi.fn();
const transcribe = vi.spyOn(api, "transcribe");

class FakeRecorder {
  static isTypeSupported = (type: string) => type === "audio/mp4";
  state = "inactive";
  mimeType = "audio/mp4";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["sound"]) });
    this.onstop?.();
  }
}

let volume = 0;
const closeContext = vi.fn(() => Promise.resolve());
class FakeAudioContext {
  state = "running";
  resume = () => Promise.resolve();
  close = closeContext;
  createMediaStreamSource = () => ({ connect: () => undefined });
  createAnalyser = () => ({ fftSize: 8, getFloatTimeDomainData: (samples: Float32Array) => samples.fill(volume) });
}

beforeEach(() => {
  volume = 0;
  closeContext.mockClear();
  vi.useFakeTimers();
  stubResizeObserver();
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  onSend.mockReset();
  transcribe.mockReset().mockResolvedValue("hello there");
  stopTrack.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
});

const onSend = vi.fn();
const ui = (voice = true, chatKey = "one") => <Composer disabled={false} vision={false} providerName="Dolphin" voice={voice} chatKey={chatKey} onSend={onSend} onStop={() => undefined} />;
const show = (voice = true) => render(ui(voice));
const send = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send" });
const mic = () => screen.getByRole("button", { name: /Voice input|Finish recording|Writing down/ });
const field = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

// jsdom has no PointerEvent, so the coordinates and pointer type are put on a plain mouse event.
function pointer(type: string, pointerType: string, clientX = 0) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(mic(), event);
}

describe("Voice input", () => {
  it("adds what was said to the draft when the hold ends, without sending it", async () => {
    show();
    fireEvent.change(field(), { target: { value: "Well," } });
    pointer("pointerdown", "touch");
    await wait(1000);
    expect(screen.getByRole("status").textContent).toContain("Release to write");
    pointer("pointerup", "touch");
    await wait(0);

    expect(field().value).toBe("Well, hello there");
    expect(transcribe.mock.calls[0]?.[0].type).toBe("audio/mp4");
    expect(stopTrack).toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("drops the recording when the finger slides away", async () => {
    show();
    pointer("pointerdown", "touch");
    await wait(1000);
    pointer("pointermove", "touch", 200);
    expect(screen.getByRole("status").textContent).toBe("Release to cancel");
    pointer("pointerup", "touch", 200);
    await wait(0);

    expect(transcribe).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalled();
  });

  it("explains a short tap instead of recording it", async () => {
    show();
    pointer("pointerdown", "touch");
    await wait(100);
    pointer("pointerup", "touch");
    await wait(0);

    expect(screen.getByText("Hold the microphone while you talk.")).toBeTruthy();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("closes the microphone when it is allowed only after the release", async () => {
    let allow: (stream: unknown) => void = () => undefined;
    getUserMedia.mockReturnValue(new Promise((resolve) => (allow = resolve)));
    show();
    pointer("pointerdown", "touch");
    await wait(1000);
    pointer("pointerup", "touch");
    allow({ getTracks: () => [{ stop: stopTrack }] });
    await wait(0);

    expect(stopTrack).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Voice input" })).toBeTruthy();
    expect(screen.getByText(/not ready yet/)).toBeTruthy();
  });

  it("starts and finishes with mouse clicks", async () => {
    show();
    pointer("pointerdown", "mouse");
    await wait(100);
    pointer("pointerup", "mouse");
    await wait(3000);
    expect(screen.getByRole("status").textContent).toBe("Stops when you finish talking");
    pointer("pointerdown", "mouse");
    pointer("pointerup", "mouse");
    await wait(0);

    expect(field().value).toBe("hello there");
  });

  it("starts and finishes from the keyboard", async () => {
    show();
    fireEvent.click(mic(), { detail: 0 });
    await wait(1000);
    fireEvent.click(mic(), { detail: 0 });
    await wait(0);

    expect(field().value).toBe("hello there");
  });

  it("says why when the microphone is blocked or the server refuses", async () => {
    getUserMedia.mockRejectedValueOnce(new DOMException("no", "NotAllowedError"));
    show();
    fireEvent.click(mic(), { detail: 0 });
    await wait(0);
    expect(screen.getByText(/can't use the microphone/)).toBeTruthy();

    transcribe.mockRejectedValueOnce(new Error("OpenAI is out of credit"));
    fireEvent.click(mic(), { detail: 0 });
    await wait(1000);
    fireEvent.click(mic(), { detail: 0 });
    await wait(0);
    expect(screen.getByText("OpenAI is out of credit")).toBeTruthy();
  });

  it("finishes the recording on Send and sends it with the draft", async () => {
    show();
    fireEvent.change(field(), { target: { value: "Well," } });
    fireEvent.click(mic(), { detail: 0 });
    await wait(1000);
    fireEvent.click(send());
    expect(stopTrack).toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    await wait(0);

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toBe("Well, hello there");
    expect(field().value).toBe("");
  });

  it("sends once when Enter is pressed during a hold", async () => {
    let answer: (text: string) => void = () => undefined;
    transcribe.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    pointer("pointerdown", "mouse");
    await wait(1000);
    fireEvent.keyDown(field(), { key: "Enter" });
    pointer("pointerup", "mouse");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(send().disabled).toBe(true);
    answer("hello there");
    await wait(0);

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]?.[0]).toBe("hello there");
  });

  it("keeps the draft when the recording fails after Send", async () => {
    transcribe.mockRejectedValueOnce(new Error("OpenAI is out of credit"));
    show();
    fireEvent.change(field(), { target: { value: "Well," } });
    fireEvent.click(mic(), { detail: 0 });
    await wait(1000);
    fireEvent.click(send());
    await wait(0);

    expect(onSend).not.toHaveBeenCalled();
    expect(field().value).toBe("Well,");
    expect(screen.getByText("OpenAI is out of credit")).toBeTruthy();
  });

  it("does not send to a chat opened while the words were being written down", async () => {
    let answer: (text: string) => void = () => undefined;
    transcribe.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { rerender } = show();
    fireEvent.click(mic(), { detail: 0 });
    await wait(1000);
    fireEvent.click(send());
    rerender(ui(true, "two"));
    answer("hello there");
    await wait(0);

    expect(onSend).not.toHaveBeenCalled();
    expect(field().value).toBe("hello there");
  });

  it("stops a clicked recording by itself after the talking ends", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    show();
    pointer("pointerdown", "mouse");
    await wait(100);
    pointer("pointerup", "mouse");
    volume = 0.1;
    await wait(3000);
    expect(transcribe).not.toHaveBeenCalled();
    volume = 0;
    await wait(2500);

    expect(field().value).toBe("hello there");
    expect(onSend).not.toHaveBeenCalled();
    expect(closeContext).toHaveBeenCalled();
  });

  it("drops a clicked recording in which nobody talks", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    show();
    fireEvent.click(mic(), { detail: 0 });
    await wait(9000);

    expect(screen.getByText(/No speech heard/)).toBeTruthy();
    expect(stopTrack).toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("never stops by itself while the button is held", async () => {
    vi.stubGlobal("AudioContext", FakeAudioContext);
    show();
    pointer("pointerdown", "touch");
    await wait(20_000);
    expect(screen.getByRole("status").textContent).toContain("Release to write");
    pointer("pointerup", "touch");
    await wait(0);

    expect(field().value).toBe("hello there");
  });

  it("turns the microphone off when the composer goes away", async () => {
    const { unmount } = show();
    fireEvent.click(mic(), { detail: 0 });
    await wait(1000);
    unmount();

    expect(stopTrack).toHaveBeenCalled();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("is hidden without a usable OpenAI key", () => {
    show(false);
    expect(screen.queryByRole("button", { name: "Voice input" })).toBeNull();

    const list = (over: object) => ({ active: "a", profiles: [{ configured: true, needs_key: true, base_url: "https://api.openai.com/v1", ...over }] }) as unknown as ProfileList;
    expect(canTranscribe(list({}))).toBe(true);
    expect(canTranscribe(list({ configured: false }))).toBe(false);
    expect(canTranscribe(list({ managed: true }))).toBe(false);
    expect(canTranscribe(list({ base_url: "https://api.example.com/v1" }))).toBe(false);
    expect(canTranscribe(undefined)).toBe(false);
  });
});
