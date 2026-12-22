/** A navigation runs again only after a change of the network of the machine. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { navigate } from "../navigate.ts";

/** A page whose first `failures` navigations fail with `message`. */
const failingPage = (message: string, failures: number) => {
  const page = {
    calls: 0,
    goto: () => {
      page.calls += 1;
      return page.calls <= failures ? Promise.reject(new Error(message)) : Promise.resolve(null);
    },
  };
  return page;
};

const URL = "http://localhost/en";
const CHANGED = `page.goto: net::ERR_NETWORK_CHANGED at ${URL}`;

describe("navigate", () => {
  it.live("runs again after a network change", () =>
    Effect.gen(function* () {
      const page = failingPage(CHANGED, 1);
      yield* navigate(page, URL);
      expect(page.calls).toBe(2);
    }),
  );

  it.live("fails after four network changes", () =>
    Effect.gen(function* () {
      const page = failingPage(CHANGED, 9);
      expect(Exit.isFailure(yield* Effect.exit(navigate(page, URL)))).toBe(true);
      expect(page.calls).toBe(4);
    }),
  );

  it.live("fails at once after another error", () =>
    Effect.gen(function* () {
      const page = failingPage(`page.goto: net::ERR_CONNECTION_REFUSED at ${URL}`, 1);
      expect(Exit.isFailure(yield* Effect.exit(navigate(page, URL)))).toBe(true);
      expect(page.calls).toBe(1);
    }),
  );
});
