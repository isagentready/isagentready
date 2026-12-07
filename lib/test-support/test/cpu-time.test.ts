/**
 * The time checks must work with a CPU clock that moves in coarse ticks. On
 * Linux, the CPU clock of a thread moves in steps of about 1 ms (measured in
 * a `node:24` container), so one short run often measures 0 ms. These tests
 * give the checks a simulated clock: the work of each run moves it, and it
 * shows only whole ticks.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import {
  defaultLimits,
  type MeasureClock,
  minimumMeasureMs,
  timePerRun,
  timePerRunEffect,
} from "../src/cpu-time.ts";
import {
  expectLinearTimeEffect,
  expectRatioBelowBound,
  maxTimeRatio,
  timeRatio,
} from "../src/scaling.ts";

interface SimulatedClock {
  readonly clock: MeasureClock;
  readonly spend: (ms: number) => void;
}

/** A clock that shows the spent CPU time in whole ticks of `tickMs`. */
const tickClock = (tickMs: number): SimulatedClock => {
  let spent = 0.3;
  return {
    clock: {
      cpu: () => Math.floor(spent / tickMs) * tickMs,
      wall: () => spent,
    },
    spend: (ms) => {
      spent += ms;
    },
  };
};

/** A CPU clock that does not move, and a wall clock that the work moves. */
const stuckClock = (): SimulatedClock => {
  let spent = 0;
  return {
    clock: { cpu: () => 7, wall: () => spent },
    spend: (ms) => {
      spent += ms;
    },
  };
};

/** Linear simulated work: 0.01 ms for each unit of size. */
const msPerUnit = 0.01;

describe("the time of one run", () => {
  it("is not 0 when one run is shorter than one tick", () => {
    const { clock, spend } = tickClock(1);
    const time = timePerRun(() => spend(0.05), clock);
    expect(time).toBeGreaterThan(0.045);
    expect(time).toBeLessThan(0.055);
  });

  it("repeats a short run until the CPU clock moves the minimum time", () => {
    const { clock, spend } = tickClock(1);
    let runs = 0;
    timePerRun(() => {
      runs += 1;
      spend(0.05);
    }, clock);
    expect(runs * 0.05).toBeGreaterThanOrEqual(minimumMeasureMs - 1);
  });

  it("runs a long run one time", () => {
    const { clock, spend } = tickClock(1);
    let runs = 0;
    const time = timePerRun(() => {
      runs += 1;
      spend(minimumMeasureMs * 2);
    }, clock);
    expect(runs).toBe(1);
    expect(time).toBe(minimumMeasureMs * 2);
  });

  it("gives NaN, not the wall time, when the CPU clock does not move", () => {
    const { clock, spend } = stuckClock();
    expect(timePerRun(() => spend(0.5), clock)).toBeNaN();
  });

  it("stops when neither clock moves", () => {
    const fixed: MeasureClock = { cpu: () => 3, wall: () => 3 };
    expect(timePerRun(() => undefined, fixed, { ...defaultLimits, runs: 2 ** 16 })).toBeNaN();
  });

  it.effect("stops an Effect when neither clock moves", () =>
    Effect.gen(function* () {
      const fixed: MeasureClock = { cpu: () => 3, wall: () => 3 };
      expect(
        yield* timePerRunEffect(Effect.void, fixed, { ...defaultLimits, runs: 2 ** 16 }),
      ).toBeNaN();
    }),
  );
});

describe("the time ratio with a coarse clock", () => {
  it("measures linear work as a ratio near 16, not NaN or Infinity", () => {
    const { clock, spend } = tickClock(1);
    const ratio = timeRatio(
      5,
      (size) => size,
      (size) => spend(size * msPerUnit),
      clock,
    );
    expect(ratio).toBeGreaterThan(14);
    expect(ratio).toBeLessThan(18);
  });

  it("measures linear work with ticks of 4 ms", () => {
    const { clock, spend } = tickClock(4);
    const ratio = timeRatio(
      5,
      (size) => size,
      (size) => spend(size * msPerUnit),
      clock,
    );
    expect(ratio).toBeGreaterThan(12);
    expect(ratio).toBeLessThan(20);
  });

  it("measures quadratic work as a ratio near 256", () => {
    const { clock, spend } = tickClock(1);
    const ratio = timeRatio(
      5,
      (size) => size,
      (size) => spend(size * size * msPerUnit),
      clock,
    );
    expect(ratio).toBeGreaterThan(230);
    expect(ratio).toBeLessThan(280);
  });

  it.effect("accepts linear work of an Effect", () => {
    const { clock, spend } = tickClock(1);
    return expectLinearTimeEffect((scale) => Effect.sync(() => spend(scale * msPerUnit)), clock);
  });

  it.effect("rejects quadratic work of an Effect", () =>
    Effect.gen(function* () {
      const { clock, spend } = tickClock(1);
      const exit = yield* Effect.exit(
        expectLinearTimeEffect(
          (scale) => Effect.sync(() => spend(scale * scale * msPerUnit)),
          clock,
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it("does not pass quadratic work when each run pauses the thread for a second", () => {
    // The thread waits 1 001 ms of wall time in each run, before its CPU
    // clock of 1 ms ticks moves: a heavily loaded machine.
    let cpu = 0;
    let wall = 0;
    const paused: MeasureClock = { cpu: () => Math.floor(cpu), wall: () => wall };
    const ratio = timeRatio(
      1,
      (size) => size,
      (size) => {
        cpu += (size * size) / 64;
        wall += 1001 + (size * size) / 64;
      },
      paused,
    );
    expect(ratio < maxTimeRatio).toBe(false);
  });

  // Round 2 of the review: the CPU clock starts 0.7 ms into a tick, a garbage
  // collection of 0.8 ms falls outside each sample, and each run pauses the
  // thread for 10 s. The small input then measures 1 tick for 0.2 ms of work.
  const partialTickClock = (): SimulatedClock => {
    let cpuUs = 700;
    let wallUs = 0;
    let reads = 0;
    return {
      clock: {
        cpu: () => {
          if (reads % 2 === 0) {
            cpuUs += 800;
            wallUs += 800;
          }
          reads += 1;
          return Math.floor(cpuUs / 1000);
        },
        wall: () => wallUs / 1000,
      },
      spend: (ms) => {
        cpuUs += ms * 1000;
        wallUs += 10_001_000 + ms * 1000;
      },
    };
  };

  it("does not pass quadratic work on a partial tick below the minimum", () => {
    const { clock, spend } = partialTickClock();
    const ratio = timeRatio(
      1,
      (size) => size,
      (size) => spend(0.2 * size * size),
      clock,
    );
    expect(ratio < maxTimeRatio).toBe(false);
  });

  it.effect("does not pass quadratic work of an Effect on a partial tick", () =>
    Effect.gen(function* () {
      const { clock, spend } = partialTickClock();
      const exit = yield* Effect.exit(
        expectLinearTimeEffect((scale) => Effect.sync(() => spend(0.2 * scale * scale)), clock),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it("names a stopped clock only for a ratio of NaN", () => {
    expect(() => expectRatioBelowBound(256)).toThrow(/^expected 256 to be less than 100/);
    expect(() => expectRatioBelowBound(Number.NaN)).toThrow(/did not move/);
    expect(() => expectRatioBelowBound(16)).not.toThrow();
  });
});
