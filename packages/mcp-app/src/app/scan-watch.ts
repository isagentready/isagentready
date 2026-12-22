/** Reads the state of a running scan until it ends. It starts no scan. */

const POLL_MS = 4000;
const LIMIT_MS = 300_000;
/** The view stops after this number of reads without a usable answer in a row. */
const FAILURE_LIMIT = 3;

export type WatchStep<End> =
  | { readonly kind: "running" }
  /** No usable answer. The scan can still run. */
  | { readonly kind: "no_answer" }
  | { readonly kind: "end"; readonly end: End };

interface WatchOptions<End> {
  /** Reads the newest state. `null`: the host ended the view. */
  readonly read: () => Promise<WatchStep<End> | null>;
  readonly slowAfterMs: number;
  readonly onSlow: () => void;
  readonly onEnd: (end: End) => void;
  /** The view waits no longer. The scan can still finish. */
  readonly onStop: () => void;
}

/** Starts to read. The result stops it: no callback runs after that. */
export const watchScan = <End>(options: WatchOptions<End>): (() => void) => {
  let timers: ReadonlyArray<ReturnType<typeof setTimeout>> = [];
  let isOpen = true;
  let failures = 0;

  const stop = (): void => {
    isOpen = false;
    timers.forEach(clearTimeout);
  };
  const giveUp = (): void => {
    stop();
    options.onStop();
  };
  const later = (run: () => void, delayMs: number): void => {
    timers = [...timers, setTimeout(run, delayMs)];
  };

  const poll = async (): Promise<void> => {
    const step = await options.read();
    if (!isOpen || step === null) {
      return;
    }
    if (step.kind === "end") {
      stop();
      options.onEnd(step.end);
      return;
    }
    failures = step.kind === "no_answer" ? failures + 1 : 0;
    if (failures >= FAILURE_LIMIT) {
      giveUp();
    } else {
      later(next, POLL_MS);
    }
  };
  const next = (): void => void poll();

  later(next, POLL_MS);
  later(options.onSlow, options.slowAfterMs);
  later(giveUp, LIMIT_MS);
  return stop;
};
