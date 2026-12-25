/**
 * Unit tests for `makeProgressHub`: cancel token cleanup alarm, terminal retention
 * overwrite, and orphaned storage reclamation.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import {
  makeProgressHub,
  ORPHAN_RETENTION_MS,
  type ProgressHubSocket,
  RETENTION_MS,
} from "../src/scans/progressHub.ts";

const makeMemoryHub = Effect.gen(function* () {
  const entries = yield* Ref.make(new Map<string, unknown>());
  const alarm = yield* Ref.make<number | null>(null);
  const closed = yield* Ref.make<Array<string>>([]);
  const sockets: Array<ProgressHubSocket<never>> = [
    {
      send: () => Effect.void,
      close: (_code, reason) => Ref.update(closed, (all) => [...all, reason]),
    },
  ];
  const hub = makeProgressHub({
    get: (key) => Effect.map(Ref.get(entries), (map) => map.get(key)),
    put: (key, value) =>
      Ref.update(entries, (map) => {
        const next = new Map(map);
        next.set(key, value);
        return next;
      }),
    getAlarm: Ref.get(alarm),
    setAlarm: (at) => Ref.set(alarm, at),
    deleteAll: Effect.andThen(Ref.set(entries, new Map()), Ref.set(alarm, null)),
    getWebSockets: Effect.succeed(sockets),
  });
  return { hub, entries, alarm, closed };
});

describe("ScanProgressHub cleanup alarms", () => {
  it.effect(
    "schedules a cleanup alarm when storing a cancel token and clears orphaned storage",
    () =>
      Effect.gen(function* () {
        const { hub, entries, alarm, closed } = yield* makeMemoryHub;
        yield* TestClock.setTime(1_000);

        yield* hub.registerCancelToken("sha256-token-hash");
        expect(yield* hub.isCancelToken("sha256-token-hash")).toBe(true);
        expect(yield* Ref.get(alarm)).toBe(1_000 + ORPHAN_RETENTION_MS);

        // No terminal phase ever arrives. When the alarm fires, storage is cleared.
        yield* hub.alarm;
        expect(yield* hub.isCancelToken("sha256-token-hash")).toBe(false);
        expect(yield* hub.current).toBeNull();
        expect((yield* Ref.get(entries)).size).toBe(0);
        expect(yield* Ref.get(closed)).toEqual(["expired"]);
      }),
  );

  it.effect("overwrites the orphan alarm with the shorter terminal retention alarm", () =>
    Effect.gen(function* () {
      const { hub, alarm } = yield* makeMemoryHub;
      yield* TestClock.setTime(1_000);

      yield* hub.registerCancelToken("sha256-token-hash");
      expect(yield* Ref.get(alarm)).toBe(1_000 + ORPHAN_RETENTION_MS);

      yield* TestClock.setTime(5_000);
      yield* hub.publish("scan-1", { _tag: "Failed", error: "site timed out" });
      expect(yield* Ref.get(alarm)).toBe(5_000 + RETENTION_MS);
    }),
  );

  it.effect("does not push back a shorter terminal alarm if registerCancelToken arrives late", () =>
    Effect.gen(function* () {
      const { hub, alarm } = yield* makeMemoryHub;
      yield* TestClock.setTime(5_000);

      yield* hub.publish("scan-1", { _tag: "Completed" });
      expect(yield* Ref.get(alarm)).toBe(5_000 + RETENTION_MS);

      yield* TestClock.setTime(6_000);
      yield* hub.registerCancelToken("sha256-late-token");
      expect(yield* Ref.get(alarm)).toBe(5_000 + RETENTION_MS);
    }),
  );

  it.effect("schedules the orphan alarm on retry when the token exists without an alarm", () =>
    Effect.gen(function* () {
      const { hub, entries, alarm } = yield* makeMemoryHub;
      yield* Ref.update(entries, (map) => {
        const next = new Map(map);
        next.set("cancel-token-hash", "sha256-token-hash");
        return next;
      });
      expect(yield* Ref.get(alarm)).toBeNull();

      yield* TestClock.setTime(2_000);
      yield* hub.registerCancelToken("sha256-token-hash");
      expect(yield* Ref.get(alarm)).toBe(2_000 + ORPHAN_RETENTION_MS);
    }),
  );
});
