import * as Effect from "effect/Effect";

/**
 * CPU time of the current thread, in milliseconds. A test that bounds the
 * cost of a function reads this clock and not the wall clock: the load of
 * other processes on the machine stretches wall time many times over, but
 * changes the CPU time of this thread much less (measured: the median about
 * 2 times, the worst of 9 runs about 4 times, with 14 busy loops on 10 cores).
 *
 * The clock is coarse on Linux: it moves in steps of about 1 ms (measured in
 * a `node:24` container), so one short run often measures 0 ms. A test that
 * compares two times uses `timePerRun`, which repeats a run until the clock
 * moves enough.
 */
export const cpuNow = (): number => {
  const usage = process.threadCpuUsage();
  return (usage.user + usage.system) / 1000;
};

/** The two clocks of a measurement, in milliseconds. A test can give a simulated clock. */
export interface MeasureClock {
  readonly cpu: () => number;
  readonly wall: () => number;
}

export const threadClock: MeasureClock = { cpu: cpuNow, wall: () => performance.now() };

/**
 * The CPU time of one measurement, at least. One tick of 1 ms is then at most
 * 5 percent of the measurement, and one tick of 4 ms at most 20 percent.
 */
export const minimumMeasureMs = 20;

/**
 * The limits of one measurement. When a measurement reaches a limit before
 * the CPU clock moved `minimumMeasureMs`, the result is `NaN`, and the check
 * fails. A measurement never uses the wall time or a part of the minimum: a
 * pause of the thread or one tick out of a few would then decide the ratio,
 * and a function that grows too fast could pass.
 *
 * - `wallMs`: 20 ms of CPU time in 10 s of wall time is a share of 0.2
 *   percent of one core. Only an extreme load stops a measurement here.
 * - `runs`: this count stops a loop with two clocks that do not move. An
 *   empty run on Linux needs more than 2^24 runs for 20 ms (measured), so
 *   the default is 2^30.
 */
export interface MeasureLimits {
  readonly wallMs: number;
  readonly runs: number;
}

export const defaultLimits: MeasureLimits = { wallMs: 10_000, runs: 2 ** 30 };

interface Start {
  readonly cpu: number;
  readonly wall: number;
}

const startOf = (clock: MeasureClock): Start => ({ cpu: clock.cpu(), wall: clock.wall() });

/** The CPU time of one run after `count` runs, or `undefined` when the measurement continues. */
const settled = (
  clock: MeasureClock,
  limits: MeasureLimits,
  start: Start,
  count: number,
): number | undefined => {
  const cpu = clock.cpu() - start.cpu;
  if (cpu >= minimumMeasureMs) {
    return cpu / count;
  }
  if (count >= limits.runs || clock.wall() - start.wall >= limits.wallMs) {
    return Number.NaN;
  }
  return undefined;
};

/**
 * The CPU time of one run of `run`, in milliseconds. The function runs `run`
 * in batches of 1, 2, 4 and more runs, until the CPU clock moved at least
 * `minimumMeasureMs`, and divides by the count of runs. It reads the clocks
 * only after each batch, so the cost of a clock read does not add to a short
 * run. The result is `NaN` when a limit stops the measurement first (see
 * `MeasureLimits`).
 */
export const timePerRun = (
  run: () => unknown,
  clock: MeasureClock = threadClock,
  limits: MeasureLimits = defaultLimits,
): number => {
  const start = startOf(clock);
  let count = 0;
  for (let batch = 1; ; batch *= 2) {
    for (let round = 0; round < batch; round += 1) {
      run();
    }
    count += batch;
    const time = settled(clock, limits, start, count);
    if (time !== undefined) {
      return time;
    }
  }
};

/** `timePerRun` for a run that is an `Effect`. */
export const timePerRunEffect = <E, R>(
  run: Effect.Effect<unknown, E, R>,
  clock: MeasureClock = threadClock,
  limits: MeasureLimits = defaultLimits,
): Effect.Effect<number, E, R> =>
  Effect.gen(function* () {
    const start = startOf(clock);
    let count = 0;
    for (let batch = 1; ; batch *= 2) {
      for (let round = 0; round < batch; round += 1) {
        yield* run;
      }
      count += batch;
      const time = settled(clock, limits, start, count);
      if (time !== undefined) {
        return time;
      }
    }
  });
