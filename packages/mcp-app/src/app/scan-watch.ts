/** Reads the report of a running scan until the scan ends. It starts no scan. */
import type { Report, SiteResult } from "./report.ts";

const POLL_MS = 4000;
const LIMIT_MS = 300_000;
/** The view stops after this number of reads without a usable answer in a row. */
const FAILURE_LIMIT = 3;

type WatchEnd =
  | { readonly kind: "report"; readonly report: Report }
  | { readonly kind: "unfinished" }
  | { readonly kind: "stopped" };

interface WatchOptions {
  /** Reads the newest result. `null`: the host ended the view. */
  readonly read: () => Promise<SiteResult | null>;
  readonly slowAfterMs: number;
  readonly onSlow: () => void;
  readonly onEnd: (end: WatchEnd) => void;
}

/** Starts to read. The result stops it: `onSlow` and `onEnd` then never run. */
export const watchScan = (options: WatchOptions): (() => void) => {
  let timers: ReadonlyArray<ReturnType<typeof setTimeout>> = [];
  let isOpen = true;
  let failures = 0;

  const stop = (): void => {
    isOpen = false;
    timers.forEach(clearTimeout);
  };
  const end = (result: WatchEnd): void => {
    stop();
    options.onEnd(result);
  };
  const later = (run: () => void, delayMs: number): void => {
    timers = [...timers, setTimeout(run, delayMs)];
  };

  const poll = async (): Promise<void> => {
    const result = await options.read();
    if (!isOpen || result === null) {
      return;
    }
    failures = result.kind === "failed" ? failures + 1 : 0;
    if (result.kind === "report") {
      end({ kind: "report", report: result.report });
    } else if (result.kind === "not_found") {
      // The scan was there, so no result means that it failed or that someone canceled it.
      end({ kind: "unfinished" });
    } else if (failures >= FAILURE_LIMIT) {
      end({ kind: "stopped" });
    } else {
      later(next, POLL_MS);
    }
  };
  const next = (): void => void poll();

  later(next, POLL_MS);
  later(options.onSlow, options.slowAfterMs);
  later(() => end({ kind: "stopped" }), LIMIT_MS);
  return stop;
};
