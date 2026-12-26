/**
 * The program of one quota counter object, on memory storage with one alarm. The alarm must
 * delete each value and then the object, also when the bucket gets no request after it.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { TestClock } from "effect/testing";
import { makeQuotaCounter } from "../src/scans/quotaCounter.ts";
import { memoryStore } from "./support/harness.ts";

const at = (time: string): number => Date.parse(`2027-01-01T${time}Z`);

const makeCounter = Effect.gen(function* () {
  const entries = new Map<string, unknown>();
  const alarm = yield* Ref.make<number | null>(null);
  // An alarm leaves metadata in the storage of the platform. Only `deleteAll` removes it.
  const metadata = yield* Ref.make(false);
  const counter = makeQuotaCounter(
    {
      ...memoryStore(entries),
      getAlarm: Ref.get(alarm),
      setAlarm: (time) => Effect.andThen(Ref.set(metadata, true), Ref.set(alarm, time)),
      deleteAll: Effect.suspend(() => {
        entries.clear();
        return Effect.andThen(Ref.set(metadata, false), Ref.set(alarm, null));
      }),
    },
    Clock.currentTimeMillis,
  );
  /** The platform keeps the object while its storage holds a value or metadata. */
  const exists = Effect.map(Ref.get(metadata), (left) => left || entries.size > 0);
  /**
   * Runs the alarm at its time, as the platform does. The result is that time, or `null` when no
   * alarm is set.
   */
  const runAlarm = Effect.gen(function* () {
    const time = yield* Ref.getAndSet(alarm, null);
    if (time === null) {
      return null;
    }
    yield* TestClock.setTime(time);
    yield* counter.alarm();
    return time;
  });
  return { counter, entries, exists, runAlarm };
});

describe("the alarm of a quota counter", () => {
  it.effect("keeps a daily reservation across hours and removes the object after midnight", () =>
    Effect.gen(function* () {
      const { counter, exists, runAlarm } = yield* makeCounter;
      const day = Math.floor(at("00:00:00") / 86_400_000);
      const take = (requestId: string) =>
        counter.consumeDay({ requestId, day, units: 1, limit: 1 });
      yield* TestClock.setTime(at("00:30:00"));
      expect(yield* take("a")).toEqual({ _tag: "Allowed" });
      yield* TestClock.setTime(at("22:30:00.500"));
      expect(yield* take("a")).toEqual({ _tag: "Allowed" });
      expect(yield* take("b")).toEqual({ _tag: "Denied", retryAfterSeconds: 5400 });
      yield* counter.refund("a");
      expect(yield* take("b")).toEqual({ _tag: "Allowed" });
      expect(yield* runAlarm).toBe(Date.parse("2027-01-02T00:00:01Z"));
      expect(yield* exists).toBe(false);
      expect(yield* take("c")).toEqual({ _tag: "Denied", retryAfterSeconds: 1 });
      expect(yield* exists).toBe(false);
    }),
  );

  it.effect("ends the object of a bucket without a later request", () =>
    Effect.gen(function* () {
      const { counter, exists, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.consume({ requestId: "a", units: 1, limit: 5 });
      expect(yield* exists).toBe(true);

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect(yield* exists).toBe(false);
      expect(yield* runAlarm).toBeNull();
    }),
  );

  it.effect("keeps an admission that is longer than the hour window", () =>
    Effect.gen(function* () {
      const { counter, exists, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.hit({ limit: 5 });
      expect(yield* counter.admit({ windowMs: 7_200_000 })).toBe(true);

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect(yield* counter.admit({ windowMs: 7_200_000 })).toBe(false);

      expect(yield* runAlarm).toBe(at("02:30:01"));
      expect(yield* exists).toBe(false);
    }),
  );

  it.effect("deletes the window of a request that comes before the alarm of the hour before", () =>
    Effect.gen(function* () {
      const { counter, entries, exists, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.hit({ limit: 1 });
      yield* TestClock.setTime(at("01:00:10"));
      yield* counter.hit({ limit: 1 });

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect([...entries]).toEqual([[`window:${at("01:00:00")}`, 1]]);
      expect((yield* counter.hit({ limit: 1 }))._tag).toBe("Denied");

      expect(yield* runAlarm).toBe(at("02:01:00"));
      expect(yield* exists).toBe(false);
      expect(yield* runAlarm).toBeNull();
    }),
  );

  it.effect("deletes the scan units that come before the alarm of the hour before", () =>
    Effect.gen(function* () {
      const { counter, entries, exists, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.consume({ requestId: "a", units: 1, limit: 5 });
      yield* TestClock.setTime(at("01:00:10"));
      yield* counter.consume({ requestId: "b", units: 1, limit: 5 });

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect([...entries.keys()]).toEqual([`window:${at("01:00:00")}`, "request:b"]);

      expect(yield* runAlarm).toBe(at("02:01:00"));
      expect(yield* exists).toBe(false);
      expect(yield* runAlarm).toBeNull();
    }),
  );

  it.effect("runs first at the end of a shorter window of the same counter", () =>
    Effect.gen(function* () {
      const { counter, entries, exists, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.hit({ limit: 5 });
      yield* TestClock.setTime(at("01:00:10"));
      yield* counter.hit({ limit: 5 });
      yield* counter.takeSpan({ requestId: "a", limit: 5, windowMs: 600_000 });

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect(yield* runAlarm).toBe(at("01:10:01"));
      expect([...entries.keys()]).toEqual([`window:${at("01:00:00")}`]);

      expect(yield* runAlarm).toBe(at("02:01:00"));
      expect(yield* exists).toBe(false);
      expect(yield* runAlarm).toBeNull();
    }),
  );
});
