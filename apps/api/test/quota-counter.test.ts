/**
 * The program of one quota counter object, on memory storage with one alarm. The alarm must
 * delete each value, also when the bucket gets no request after it.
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
  const counter = makeQuotaCounter(
    {
      ...memoryStore(entries),
      getAlarm: Ref.get(alarm),
      setAlarm: (time) => Ref.set(alarm, time),
    },
    Clock.currentTimeMillis,
  );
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
  return { counter, entries, runAlarm };
});

describe("the alarm of a quota counter", () => {
  it.effect("deletes the window of a request that comes before the alarm of the hour before", () =>
    Effect.gen(function* () {
      const { counter, entries, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.hit({ limit: 1 });
      yield* TestClock.setTime(at("01:00:10"));
      yield* counter.hit({ limit: 1 });

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect([...entries]).toEqual([[`window:${at("01:00:00")}`, 1]]);
      expect((yield* counter.hit({ limit: 1 }))._tag).toBe("Denied");

      expect(yield* runAlarm).toBe(at("02:01:00"));
      expect([...entries]).toEqual([]);
      expect(yield* runAlarm).toBeNull();
    }),
  );

  it.effect("deletes the scan units that come before the alarm of the hour before", () =>
    Effect.gen(function* () {
      const { counter, entries, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.consume({ requestId: "a", units: 1, limit: 5 });
      yield* TestClock.setTime(at("01:00:10"));
      yield* counter.consume({ requestId: "b", units: 1, limit: 5 });

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect([...entries.keys()]).toEqual([`window:${at("01:00:00")}`, "request:b"]);

      expect(yield* runAlarm).toBe(at("02:01:00"));
      expect([...entries]).toEqual([]);
      expect(yield* runAlarm).toBeNull();
    }),
  );

  it.effect("runs first at the end of a shorter window of the same counter", () =>
    Effect.gen(function* () {
      const { counter, entries, runAlarm } = yield* makeCounter;
      yield* TestClock.setTime(at("00:30:00"));
      yield* counter.hit({ limit: 5 });
      yield* TestClock.setTime(at("01:00:10"));
      yield* counter.hit({ limit: 5 });
      yield* counter.takeSpan({ requestId: "a", limit: 5, windowMs: 600_000 });

      expect(yield* runAlarm).toBe(at("01:01:00"));
      expect(yield* runAlarm).toBe(at("01:10:01"));
      expect([...entries.keys()]).toEqual([`window:${at("01:00:00")}`]);

      expect(yield* runAlarm).toBe(at("02:01:00"));
      expect([...entries]).toEqual([]);
      expect(yield* runAlarm).toBeNull();
    }),
  );
});
