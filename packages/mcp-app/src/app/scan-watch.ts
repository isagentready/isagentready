/** Reads the state of a running scan until it ends. It starts no scan. */

const POLL_MS = 4000;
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
  readonly onEnd: (end: End) => void;
  /** The host gives no usable answer. The scan can still finish. */
  readonly onNoAnswer: () => void;
}

/** Starts to read. The result stops it: no callback runs after that. */
export const watchScan = <End>({ read, onEnd, onNoAnswer }: WatchOptions<End>): (() => void) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isOpen = true;
  let failures = 0;

  const stop = (): void => {
    isOpen = false;
    clearTimeout(timer);
  };

  const poll = async (): Promise<void> => {
    const step = await read();
    if (!isOpen || step === null) {
      return;
    }
    if (step.kind === "end") {
      stop();
      onEnd(step.end);
      return;
    }
    failures = step.kind === "no_answer" ? failures + 1 : 0;
    if (failures >= FAILURE_LIMIT) {
      stop();
      onNoAnswer();
    } else {
      later();
    }
  };
  const later = (): void => {
    timer = setTimeout(() => void poll(), POLL_MS);
  };

  later();
  return stop;
};
