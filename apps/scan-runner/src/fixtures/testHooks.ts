/**
 * The test hooks of the stack lane. Only fixture mode installs them, and
 * each acts only on its own fixture host.
 *
 * - `block.fixture.test`: the first checker blocks the thread of the
 *   container in synchronous code, as a checker can do on a hostile page.
 *   JavaScript cannot interrupt the loop, so only the host can end the scan:
 *   it destroys the container at the deadline.
 * - `broken.fixture.test`: the security checker fails. The scanner gives the
 *   category its error result, so the category is unavailable and the scan
 *   has no overall score.
 * - `heap.fixture.test`: the security checker fails with a defect whose tag
 *   names the V8 heap limit of the process in MB (`heap_limit_mb_<n>`). The
 *   result shows it in the error checkpoint of the category, so the stack
 *   lane reads the heap limit that the container started with.
 * - `oom-heap.fixture.test`: the first checker grows the V8 heap without end. V8 aborts the
 *   process at the heap limit of the runner (exit 134).
 * - `oom-instance.fixture.test`: the first checker fills memory outside the V8 heap until the
 *   container passes the memory of its instance, and the platform kills it (exit 137).
 *
 * The two memory hooks prove on a test stage of Cloudflare that the runner host maps a
 * memory exit to `RunnerOutOfMemory` (docs/architecture/shadow-period.md).
 */
import { getHeapStatistics } from "node:v8";
import type { Checker } from "@isagentready/scanner/checker";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

/** Longer than each scan deadline. */
const BLOCK_MS = 10 * 60_000;

const blockingUrl = /^https?:\/\/block\.fixture\.test(?::\d+)?\//i;
const brokenUrl = /^https?:\/\/broken\.fixture\.test(?::\d+)?\//i;
const heapUrl = /^https?:\/\/heap\.fixture\.test(?::\d+)?\//i;
const oomHeapUrl = /^https?:\/\/oom-heap\.fixture\.test(?::\d+)?\//i;
const oomInstanceUrl = /^https?:\/\/oom-instance\.fixture\.test(?::\d+)?\//i;

/** How a memory hook ends the process. */
type MemoryExhaustion = "heap" | "instance";

/** 64 MiB per step of the instance hook. */
const INSTANCE_STEP_BYTES = 64 * 1024 * 1024;

/**
 * Allocates until the process ends. `heap` keeps arrays on the V8 heap, so V8 aborts at its
 * limit. `instance` keeps filled typed arrays, whose memory is outside the V8 heap, so the
 * process passes the memory of the instance first.
 */
const exhaustMemory = (kind: MemoryExhaustion): void => {
  const kept: Array<unknown> = [];
  for (;;) {
    kept.push(
      kind === "heap"
        ? Array.from({ length: 1_000_000 }, (_, index) => ({ index }))
        : new Uint8Array(INSTANCE_STEP_BYTES).fill(1),
    );
  }
};

const exhaustionOf = (url: string): MemoryExhaustion | undefined =>
  oomHeapUrl.test(url) ? "heap" : oomInstanceUrl.test(url) ? "instance" : undefined;

/** The heap limit of this process in MB, as the tag of a defect. */
const heapLimitDefect = (): { readonly _tag: string } => ({
  _tag: `heap_limit_mb_${Math.round(getHeapStatistics().heap_size_limit / 1024 / 1024)}`,
});

const reportingHeap = (checker: Checker): Checker => ({
  category: checker.category,
  check: (input) =>
    heapUrl.test(input.url) ? Effect.die(heapLimitDefect()) : checker.check(input),
});

/** Holds the thread for `millis`. No other fiber, timer or request runs meanwhile. */
const blockThread = (millis: number): number => {
  const end = performance.now() + millis;
  let spins = 0;
  while (performance.now() < end) {
    spins += 1;
  }
  return spins;
};

const blocking = (
  checker: Checker,
  millis: number,
  exhaust: (kind: MemoryExhaustion) => void,
): Checker => ({
  category: checker.category,
  check: (input) =>
    Effect.andThen(
      Effect.sync(() => {
        const exhaustion = exhaustionOf(input.url);
        if (exhaustion !== undefined) {
          exhaust(exhaustion);
        }
        return blockingUrl.test(input.url) ? blockThread(millis) : 0;
      }),
      checker.check(input),
    ),
});

const failing = (checker: Checker): Checker => ({
  category: checker.category,
  check: (input) =>
    brokenUrl.test(input.url)
      ? Effect.die(new Error("test hook: the checker fails on broken.fixture.test"))
      : checker.check(input),
});

/**
 * The checkers with the test hooks. `blockMs` is the length of the block. A test replaces
 * `exhaust`, so it can check the hosts of the memory hooks without an end of its process.
 */
export const withTestHooks = (
  checkers: ReadonlyArray<Checker>,
  blockMs: number = BLOCK_MS,
  exhaust: (kind: MemoryExhaustion) => void = exhaustMemory,
): ReadonlyArray<Checker> =>
  Arr.map(checkers, (checker, index) => {
    const first = index === 0 ? blocking(checker, blockMs, exhaust) : checker;
    return checker.category === "security" ? reportingHeap(failing(first)) : first;
  });
