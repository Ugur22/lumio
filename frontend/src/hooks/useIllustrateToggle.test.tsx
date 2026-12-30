// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Composer } from "../components/Composer";
import { clearUserStorage } from "../lib/auth";
import { stubMatchMedia } from "../test/helpers";
import { useIllustrateToggle } from "./useIllustrateToggle";

beforeEach(() => {
  localStorage.clear();
  stubMatchMedia();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reopened = () => renderHook(() => useIllustrateToggle()).result;

it("starts off, then stays on across reloads until it is switched off", () => {
  const first = reopened();
  expect(first.current[0]).toBe(false);
  act(() => first.current[1](true));
  expect(first.current[0]).toBe(true);

  const second = reopened();
  expect(second.current[0]).toBe(true);
  act(() => second.current[1](false));
  expect(second.current[0]).toBe(false);
  expect(reopened().current[0]).toBe(false);
});

it("is forgotten on sign-out", () => {
  const page = reopened();
  act(() => page.current[1](true));
  expect(reopened().current[0]).toBe(true);
  clearUserStorage();
  expect(reopened().current[0]).toBe(false);
});

it("illustrates messages sent after a reload without another click", () => {
  const onSend = vi.fn();
  function Page() {
    return <Composer disabled={false} vision={false} canIllustrate illustrationToggle={useIllustrateToggle()} providerName="Groq" onSend={onSend} onStop={() => undefined} />;
  }
  const page = render(<Page />);
  fireEvent.click(screen.getByRole("button", { name: "Add to message" }));
  fireEvent.click(screen.getByRole("button", { name: "Illustrate the reply" }));
  page.unmount();

  render(<Page />);
  const box = screen.getByRole("textbox");
  fireEvent.change(box, { target: { value: "a foggy harbor" } });
  fireEvent.keyDown(box, { key: "Enter" });
  expect(onSend).toHaveBeenCalledWith("a foggy harbor", [], false, true);
});
