/**
 * Scaling checks that do not fail by chance on a loaded machine.
 *
 * A function that reads a structure (an HTML tree, a JSON value, a list) gets
 * a copy of its input in which each object is a `Proxy` that counts each
 * property read. The count is the work of the function: it does not depend on
 * the load of the machine. A linear function reads about 16 times as much at
 * size 16n as at size n, a quadratic one about 256 times. The check fails
 * above `maxStepRatio` (24). The production code has no counter: only the
 * test input counts, so the scanner pays nothing.
 *
 * A function that reads a string spends its time in native string and regex
 * code, which a counter cannot see. The time check runs one input of size n
 * and one of size 16n, collects the garbage before each measurement, and
 * compares the fastest of 7 measurements of each size. One measurement
 * repeats a run until the CPU clock moved at least 20 ms (`timePerRun`): on
 * Linux the clock moves in steps of about 1 ms, and one short run would
 * measure 0 ms. A quadratic function gives a ratio near 256.
 * A linear function gives 16 in theory, but up to 40 in practice: a string of
 * 2 MB does not fit in the processor caches (measured on this machine at a
 * load average of 20 to 35). The bound of 100 leaves a factor of 2.5 on each
 * side. Load slows down both sizes, and the fastest run of each keeps the
 * ratio. A time ratio catches a quadratic term only when it dominates the
 * linear work at size 16n. A mild quadratic term with a large constant
 * divisor can stay below `maxTimeRatio`.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { type MeasureClock, threadClock, timePerRun, timePerRunEffect } from "./cpu-time.ts";

const growth = 16;

/**
 * The timeout of a test that runs a scaling check. The check measures each
 * input 7 times, at least 20 ms of CPU time each, which takes seconds on a
 * loaded machine. The assertion that matters is the ratio (or the step count):
 * the timeout only stops a hang. The other tests keep the default timeout.
 */
export const heavyTestTimeout = 60_000;
/**
 * Vitest options for wall-clock `expectLinearTime*` benchmarks. Tagged so the
 * PR unit lane (`--tagsFilter '!scaling'`) skips wall-clock timing checks while
 * `pnpm test:scaling` runs them in the dedicated benchmark workflow.
 */
export const scalingTestOptions: { readonly timeout: number; readonly tags: Array<string> } = {
  timeout: heavyTestTimeout,
  tags: ["scaling"],
};
export const maxStepRatio = 24;
export const maxTimeRatio = 100;
const runs = 7;

/** A counter of property reads. */
interface StepCounter {
  steps: number;
}

/** The copy holds the same keys and values as the input, so it has its type. */
const sameShape = <A>(_copy: unknown, _input: A): _copy is A => true;

/**
 * A copy of `value` in which each object and each list counts the reads of
 * its properties in `counter`. The copy uses its own stack, so a deep value
 * does not overflow the call stack. Strings, numbers and booleans stay as
 * they are.
 */
const counted = <A>(value: A, counter: StepCounter): A => {
  const copies = new Map<object, object>();
  const wrap = (source: object): object => {
    const known = copies.get(source);
    if (known !== undefined) {
      return known;
    }
    const target: Record<string | symbol, unknown> | Array<unknown> = Arr.isArray(source) ? [] : {};
    const proxy = new Proxy(target, {
      get: (object, key, receiver) => {
        counter.steps += 1;
        return Reflect.get(object, key, receiver);
      },
    });
    copies.set(source, proxy);
    pending.push([source, target]);
    return proxy;
  };
  const pending: Array<readonly [object, Record<string | symbol, unknown> | Array<unknown>]> = [];
  const root = typeof value === "object" && value !== null ? wrap(value) : value;
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [source, target] = next;
    for (const key of Reflect.ownKeys(source)) {
      const item: unknown = Reflect.get(source, key);
      Reflect.set(target, key, typeof item === "object" && item !== null ? wrap(item) : item);
    }
  }
  return sameShape(root, value) ? root : value;
};

/** The reads of `run` on a counted copy of `input`. */
export const stepsOf = <A>(input: A, run: (input: A) => unknown): number => {
  const counter: StepCounter = { steps: 0 };
  const copy = counted(input, counter);
  counter.steps = 0;
  run(copy);
  return counter.steps;
};

/** The counted reads of `run` at size 16n divided by the reads at size n. */
export const stepRatio = <A>(
  size: number,
  make: (size: number) => A,
  run: (input: A) => unknown,
): number => stepsOf(make(size * growth), run) / Math.max(1, stepsOf(make(size), run));

/** Checks that the work of `run` grows linearly from size n to 16n, by counted reads. */
export const expectLinearSteps = <A>(
  size: number,
  make: (size: number) => A,
  run: (input: A) => unknown,
): void => {
  expect(stepsOf(make(size), run)).toBeGreaterThan(0);
  expect(stepRatio(size, make, run)).toBeLessThanOrEqual(maxStepRatio);
};

// `--expose-gc` at run time, so a test can start each measurement with an empty heap.
setFlagsFromString("--expose-gc");
const collect: unknown = runInNewContext("gc");

const collectGarbage = (): void => {
  if (typeof collect === "function") {
    Reflect.apply(collect, undefined, []);
  }
};

const fastest = (run: () => unknown, clock: MeasureClock): number => {
  let best = Number.POSITIVE_INFINITY;
  for (let round = 0; round < runs; round += 1) {
    collectGarbage();
    best = Math.min(best, timePerRun(run, clock));
  }
  return best;
};

/**
 * The time of `run` at size 16n divided by the time at size n: the fastest
 * of 7 measurements of each, each after a garbage collection, on the CPU
 * clock of the thread.
 */
export const timeRatio = <A>(
  size: number,
  make: (size: number) => A,
  run: (input: A) => unknown,
  clock: MeasureClock = threadClock,
): number => {
  const small = make(size);
  const large = make(size * growth);
  run(small);
  run(large);
  return fastest(() => run(large), clock) / fastest(() => run(small), clock);
};

/**
 * Checks a time ratio. A ratio of `NaN` means that a measurement reached a
 * limit before the CPU clock moved the minimum time (see `MeasureLimits`).
 */
export const expectRatioBelowBound = (ratio: number): void => {
  expect(ratio, "the CPU clock of the thread did not move 20 ms in a measurement").not.toBeNaN();
  expect(ratio).toBeLessThan(maxTimeRatio);
};

/** Checks that the time of `run` grows linearly from size n to 16n (see `timeRatio`). */
export const expectLinearTime = <A>(
  size: number,
  make: (size: number) => A,
  run: (input: A) => unknown,
): void => {
  expectRatioBelowBound(timeRatio(size, make, run));
};

/**
 * `expectLinearTime` for a scenario that builds its own input: `run(scale)`
 * runs the scenario at size n (`scale` 1) and at size 16n (`scale` 16).
 * Each measured run also builds the input of the scenario, and for a string
 * of 2 MB that cost adds noise to the ratio. For one linear scan in a Linux
 * container under load, the highest ratio of 8 runs was 38 with the input
 * built in each run and 23 with an input built first. A CI runner gave 101
 * (issue 365). When the input can be built first, use `expectLinearTime`
 * with a `make` function.
 */
export const expectLinearTimeAt = (run: (scale: number) => unknown): void =>
  expectLinearTime(1, (scale) => scale, run);

const fastestEffect = <E, R>(
  run: Effect.Effect<unknown, E, R>,
  clock: MeasureClock,
): Effect.Effect<number, E, R> =>
  Effect.gen(function* () {
    let best = Number.POSITIVE_INFINITY;
    for (let round = 0; round < runs; round += 1) {
      collectGarbage();
      best = Math.min(best, yield* timePerRunEffect(run, clock));
    }
    return best;
  });

/** `expectLinearTimeAt` for a scenario that is an `Effect`, for example a checker run. */
export const expectLinearTimeEffect = <E, R>(
  run: (scale: number) => Effect.Effect<unknown, E, R>,
  clock: MeasureClock = threadClock,
): Effect.Effect<void, E, R> =>
  Effect.gen(function* () {
    yield* run(1);
    yield* run(growth);
    const smallTime = yield* fastestEffect(run(1), clock);
    const largeTime = yield* fastestEffect(run(growth), clock);
    expectRatioBelowBound(largeTime / smallTime);
  });
