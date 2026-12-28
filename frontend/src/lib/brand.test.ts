import { expect, it } from "vitest";
import { isLocalHost, pageTitle } from "./brand";

it("only counts this machine as local", () => {
  expect(["localhost", "127.0.0.1"].every(isLocalHost)).toBe(true);
  expect(["lumio.example", "localhost.example", "192.168.1.5", ""].some(isLocalHost)).toBe(false);
});

it("marks the tab title only on this machine", () => {
  expect([pageTitle(0, true), pageTitle(1, true)]).toEqual(["Local · Lumio", "(1) Local · Lumio"]);
  expect([pageTitle(0, false), pageTitle(1, false)]).toEqual(["Lumio", "(1) Lumio"]);
});
