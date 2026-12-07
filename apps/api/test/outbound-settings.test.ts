/**
 * The settings of the outbound host object. A test stage on a loaded machine
 * sets a longer start wait, so a slow cold start still serves the call.
 */
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { defaultHostSettings } from "../src/outbound/host.ts";
import { outboundHostSettings } from "../src/outbound/settings.ts";

const settingsFrom = (env: Record<string, string>) =>
  outboundHostSettings.pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
  );

describe("the outbound host settings", () => {
  it.effect("use the defaults when the stage sets nothing", () =>
    Effect.gen(function* () {
      expect(yield* settingsFrom({})).toEqual(defaultHostSettings);
    }),
  );

  it.effect("read the warm window and the start wait of the stage", () =>
    Effect.gen(function* () {
      expect(
        yield* settingsFrom({ OUTBOUND_WARM_MS: "4000", OUTBOUND_READY_WAIT_MS: "90000" }),
      ).toEqual({ ...defaultHostSettings, warmMs: 4_000, readyWaitMs: 90_000 });
    }),
  );

  it.effect("keep the defaults when a value is not a number", () =>
    Effect.gen(function* () {
      expect(
        yield* settingsFrom({ OUTBOUND_WARM_MS: "soon", OUTBOUND_READY_WAIT_MS: "later" }),
      ).toEqual(defaultHostSettings);
    }),
  );

  it.effect("keep the defaults when a value is zero or less", () =>
    Effect.gen(function* () {
      expect(yield* settingsFrom({ OUTBOUND_WARM_MS: "0", OUTBOUND_READY_WAIT_MS: "-1" })).toEqual(
        defaultHostSettings,
      );
    }),
  );
});
