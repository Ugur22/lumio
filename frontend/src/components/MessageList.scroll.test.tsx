// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetScrollMemory } from "../lib/scrollMemory";
import { useStream } from "../store/stream";
import type { Message } from "../types";
import { MessageList } from "./MessageList";

let notify: () => void = () => undefined;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        notify = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollTo = () => undefined;
  resetScrollMemory();
  useStream.getState().start("c1", "c1", "next chapter");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetScrollMemory();
  useStream.getState().clearAll();
});

function setBounds(section: HTMLElement, scrollHeight = 900, clientHeight = 500) {
  Object.defineProperty(section, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(section, "clientHeight", { configurable: true, value: clientHeight });
}

function list() {
  const { container } = render(<MessageList messages={[]} chatId="c1" onManage={() => undefined} />);
  const section = container.querySelector("section")!;
  setBounds(section);
  return section;
}

const pair = (q: string, a: string): Message[] => [
  { role: "user", content: q, sources: [], images: [] } as unknown as Message,
  { role: "assistant", content: a, images: [] } as unknown as Message,
];

it("keeps following the bottom when the content grows while the reader is there", () => {
  const section = list();
  act(() => notify());
  expect(section.scrollTop).toBe(900);
});

it("leaves the reader alone once they scrolled up", () => {
  const section = list();
  section.scrollTop = 100;
  act(() => {
    section.dispatchEvent(new Event("scroll"));
    notify();
  });
  expect(section.scrollTop).toBe(100);
});

it("restores each chat's saved reading position (or bottom) when switching chats", () => {
  useStream.getState().clearAll();
  const qc = new QueryClient();
  const wrap = (node: ReactElement) => <QueryClientProvider client={qc}>{node}</QueryClientProvider>;
  const m1 = pair("q1", "a1");
  const m2 = pair("q2", "a2");
  const { container, rerender } = render(wrap(<MessageList messages={m1} chatId="c1" onManage={() => undefined} />));
  const section = container.querySelector("section")!;
  setBounds(section, 1200, 500);

  // User scrolls up to position 220 in c1.
  section.scrollTop = 220;
  act(() => {
    section.dispatchEvent(new Event("scroll"));
  });

  // Switch to a blank new chat, then to c2 (never visited -> jumps to bottom).
  rerender(wrap(<MessageList messages={[]} chatId={null} streamKey="draft:1" onManage={() => undefined} />));
  section.scrollTop = 0;
  rerender(wrap(<MessageList messages={m2} chatId="c2" onManage={() => undefined} />));
  expect(section.scrollTop).toBe(1200);

  // Switch back to c1 -> restores 220 instead of resetting to top.
  rerender(wrap(<MessageList messages={m1} chatId="c1" onManage={() => undefined} />));
  expect(section.scrollTop).toBe(220);

  // Switch back to c2 (was at bottom) -> lands at bottom again.
  section.scrollTop = 0;
  rerender(wrap(<MessageList messages={m2} chatId="c2" onManage={() => undefined} />));
  expect(section.scrollTop).toBe(1200);
});
