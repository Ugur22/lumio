import { beforeEach, describe, expect, it } from "vitest";

import { useCharacterPicks } from "./characterPicks";

const store = () => useCharacterPicks.getState();

beforeEach(() => store().clearAll());

describe("character picks", () => {
  it("drops the sent picks when the reply asks nothing", () => {
    store().toggle("c1", "ada");
    store().holdSent("c1");
    expect(store().picks.c1).toBeUndefined();
    store().settleSent("c1", "nowhere");
    expect(store()).toMatchObject({ picks: {}, inFlight: {} });
  });

  it("puts the sent picks back when they are still needed, before any picked meanwhile", () => {
    store().toggle("c1", "ada");
    store().holdSent("c1");
    store().toggle("c1", "ben");
    store().settleSent("c1", "composer");
    expect(store()).toMatchObject({ picks: { c1: ["ada", "ben"] }, inFlight: {} });
  });

  it("lets picks be added and removed afterwards", () => {
    store().toggle("c1", "ada");
    store().holdSent("c1");
    store().settleSent("c1", "composer");
    store().toggle("c1", "ben");
    store().toggle("c1", "ada");
    expect(store().picks.c1).toEqual(["ben"]);
  });

  it("follows a new chat from its draft key to its id", () => {
    store().toggle("draft:1", "ada");
    store().holdSent("draft:1");
    store().toggle("draft:1", "ben");
    store().move("draft:1", "c1");
    store().settleSent("c1", "composer");
    expect(store()).toMatchObject({ picks: { c1: ["ada", "ben"] }, inFlight: {} });
  });

  it("returns to the draft when the first send of a new chat fails", () => {
    store().toggle("draft:1", "ada");
    store().holdSent("draft:1");
    store().move("draft:1", "c1");
    store().move("c1", "draft:1");
    store().restoreSent("draft:1");
    expect(store()).toMatchObject({ picks: { "draft:1": ["ada"] }, inFlight: {} });
  });

  it("removes only the characters a picture used and leaves other chats alone", () => {
    for (const id of ["ada", "ben"]) store().toggle("c1", id);
    store().toggle("c2", "ada");
    store().settleCard("c1", "card", ["ada"]);
    expect(store().picks).toEqual({ c1: ["ben"], c2: ["ada"] });
    store().dropChat("c1");
    expect(store().picks).toEqual({ c2: ["ada"] });
  });

  it("unticks a character on one card without unpicking it", () => {
    store().toggle("c1", "ada");
    store().toggleTicked("offer", "ada");
    expect(store()).toMatchObject({ picks: { c1: ["ada"] }, untickedByCard: { offer: ["ada"] } });
    store().toggleTicked("offer", "ada");
    expect(store().untickedByCard).toEqual({});
  });

  it("keeps picks for the waiting card, out of the composer, until its picture is made", () => {
    store().toggle("c1", "ada");
    store().holdSent("c1");
    store().settleSent("c1", "card");
    store().toggleTicked("card", "ben");
    expect(store()).toMatchObject({ picks: {}, inFlight: {}, heldForCard: { c1: ["ada"] }, untickedByCard: { card: ["ben"] } });
    store().settleCard("c1", "card", ["ada"]);
    expect(store()).toMatchObject({ heldForCard: {}, untickedByCard: {} });
  });

  it("does not carry picks kept for an old card into new questions, but keeps them through a failed send", () => {
    store().toggle("c1", "ada");
    store().holdSent("c1");
    store().settleSent("c1", "card");
    store().restoreSent("c1");
    expect(store().heldForCard).toEqual({ c1: ["ada"] });
    store().settleSent("c1", "composer");
    expect(store()).toMatchObject({ heldForCard: {}, picks: {} });
  });
});
