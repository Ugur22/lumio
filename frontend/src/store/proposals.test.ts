import { afterEach, expect, it } from "vitest";
import { useProposals, whenIdle } from "./proposals";

afterEach(() => useProposals.setState({ busy: {} }));

const settled = async (wait: Promise<void>) => {
  let done = false;
  void wait.then(() => (done = true));
  await Promise.resolve();
  return done;
};

it("holds a message only while its own chat is making a picture", async () => {
  const { signal } = new AbortController();
  useProposals.setState({ busy: { a: true } });
  expect(await settled(whenIdle("b", signal))).toBe(true);
  const wait = whenIdle("a", signal);
  expect(await settled(wait)).toBe(false);
  useProposals.setState({ busy: {} });
  expect(await settled(wait)).toBe(true);
});

it("stops waiting when the user presses Stop", async () => {
  const controller = new AbortController();
  useProposals.setState({ busy: { a: true } });
  const wait = whenIdle("a", controller.signal);
  controller.abort();
  expect(await settled(wait)).toBe(true);
});
