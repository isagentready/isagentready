/**
 * The exit of a runner container that stopped during a scan. The host reads
 * the exit from `monitor()` of the container, which fails with the text of
 * the runtime, for example "Container exited with unexpected exit code: 139".
 */
import { RunnerCrashed, RunnerNotReady, RunnerOutOfMemory } from "./errors.ts";
import type { ScanKind } from "./kind.ts";

/**
 * The exit codes of a runner that ran out of memory:
 * - 134 is the SIGABRT of a V8 heap abort at `--max-old-space-size` (local Docker).
 * - 139 is the exit of the same V8 heap abort on Cloudflare: the container logs
 *   "Reached heap limit Allocation failed" and then exits with SIGSEGV (measured on a test
 *   stage on 2026-12-04). The runner loads no native module, so a SIGSEGV of another cause
 *   is not expected.
 * - 137 is the SIGKILL of a container that passes the memory of its instance.
 */
const outOfMemoryExitCodes: ReadonlySet<number> = new Set([134, 137, 139]);

/**
 * The text that Cloudflare sends, without an exit code, when the platform kills a container
 * that passes the memory of its instance (measured on a test stage on 2026-12-04).
 */
const instanceMemoryPattern = /ran out of memory/i;

/** The exit code that stands for a kill at the instance memory. */
const INSTANCE_MEMORY_EXIT = 137;

const exitCodePattern = /exit code:?\s*(\d+)/i;

/** The exit code in the text of a container exit, if the text has one. */
export const exitCodeOf = (text: string): number | undefined => {
  const match = exitCodePattern.exec(text);
  return match?.[1] === undefined
    ? instanceMemoryPattern.test(text)
      ? INSTANCE_MEMORY_EXIT
      : undefined
    : Number(match[1]);
};

/**
 * The reason of a broken runner stream. It goes to the log and to the scan row.
 * The text of the failure can hold the scanned URL, and the path of a page can
 * hold a token. A page scan thus gets a fixed text.
 */
export const streamFailureReason = (kind: ScanKind, text: string): string =>
  kind === "page" ? "the runner stream failed" : text;

/**
 * The error of a runner that stopped after the scan started. `exit` is the
 * text of the container exit, or `undefined` when the host saw no exit.
 */
export const stoppedRunner = (
  reason: string,
  exit: string | undefined,
): RunnerCrashed | RunnerOutOfMemory => {
  const code = exit === undefined ? undefined : exitCodeOf(exit);
  return code !== undefined && outOfMemoryExitCodes.has(code)
    ? new RunnerOutOfMemory({ exitCode: code })
    : new RunnerCrashed({ reason });
};

/**
 * The error of a runner whose stream broke or whose container exited after `ready()`.
 *
 * - An exit code decides: a memory exit gives `RunnerOutOfMemory`, each other code
 *   `RunnerCrashed`. Both count as an attempt. This holds also before the first progress
 *   event: a page can exhaust the memory before the runner sends one.
 * - Without an exit code, a runner that sent no progress did not start its scan, as when the
 *   platform has no instance yet: `RunnerNotReady`, which is not an attempt.
 * - Without an exit code, a runner that sent progress crashed.
 */
export const runnerStopError = (
  reason: string,
  exit: string | undefined,
  progressSeen: boolean,
): RunnerCrashed | RunnerOutOfMemory | RunnerNotReady =>
  !progressSeen && (exit === undefined || exitCodeOf(exit) === undefined)
    ? new RunnerNotReady({ reason: exit ?? reason })
    : stoppedRunner(reason, exit);
