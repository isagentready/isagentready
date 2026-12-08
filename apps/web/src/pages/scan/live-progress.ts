/**
 * The live progress of a pending or running scan in the browser. The client of
 * `@isagentready/scan-progress` keeps one WebSocket with reconnect. When the socket does not
 * deliver a state, the hook asks the scan state through the server function, every five seconds,
 * as the `Retry-After` of the scan API. The hook stops at a terminal state.
 */
import {
  scanProgressUrl,
  subscribeToScanProgress,
  type ScanPhase,
} from "@isagentready/scan-progress/client";
import { useEffect, useRef, useState } from "react";
import { pollScanState } from "./server-functions.ts";

/** The progress that the scanning view shows. */
export type LiveProgress = {
  readonly phase: ScanPhase;
  readonly checker: string | null;
  readonly message: string | null;
  readonly percent: number;
  readonly queuePosition: number;
  readonly error: string | null;
  /** The status of each category step, by category id. */
  readonly steps: Readonly<Record<string, string>>;
  /** True when the page polls because the socket gives no state. */
  readonly polling: boolean;
};

export const POLL_INTERVAL_MS = 5_000;

/** The longest wait between two polls. */
const MAX_POLL_INTERVAL_MS = 60_000;

/** After this many polls, the hook polls three times less often. */
const FAST_POLLS = 24;

/**
 * The wait before the next poll: 5 s for the first two minutes, then 15 s. A refused poll waits
 * for `Retry-After`; another failed poll doubles the wait, up to one minute. A tab that polls for
 * a long scan thus spends few units of the hourly read limit of the visitor.
 */
export const nextPollDelay = (
  result:
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly error: { readonly kind: string; readonly retryAfterSeconds?: number };
      }
    | null,
  polls: number,
  previousMs: number,
): number => {
  if (result !== null && result.ok) {
    return polls < FAST_POLLS ? POLL_INTERVAL_MS : POLL_INTERVAL_MS * 3;
  }
  const retryAfter = result?.error.retryAfterSeconds;
  return retryAfter === undefined
    ? Math.min(MAX_POLL_INTERVAL_MS, previousMs * 2)
    : Math.min(MAX_POLL_INTERVAL_MS, retryAfter * 1_000);
};

/** The socket gets this time to deliver its first state before the hook polls. */
const SOCKET_GRACE_MS = 8_000;

/** `step_status_from_message/1`. */
const stepStatus = (message: string): string => {
  if (message.includes("Checking")) {
    return "active";
  }
  if (message.includes("complete")) {
    return "done";
  }
  return message.includes("failed") || message.includes("timed out") ? "error" : "active";
};

/**
 * The step statuses after a progress message of `checker`. The hub sends only its latest state,
 * so after a reconnect an earlier checker can keep a stale "active" status. The hook does not
 * guess the outcome of that checker: `progressSteps` shows only the current checker as running.
 */
export const nextSteps = (
  steps: Readonly<Record<string, string>>,
  checker: string | null,
  message: string | null,
): Readonly<Record<string, string>> =>
  checker === null || message === null ? steps : { ...steps, [checker]: stepStatus(message) };

const terminal = (phase: ScanPhase): boolean =>
  phase === "completed" || phase === "failed" || phase === "canceled";

/** The first progress of a scan from the server render. */
export const initialProgress = (
  status: "pending" | "running",
  queuePosition: number,
): LiveProgress => ({
  phase: status === "pending" ? "queued" : "running",
  checker: null,
  message: null,
  percent: 0,
  queuePosition,
  error: null,
  steps: {},
  polling: false,
});

const phaseOfStatus = (status: string): ScanPhase => {
  switch (status) {
    case "pending":
      return "queued";
    case "completed":
    case "failed":
    case "canceled":
    case "running":
      return status;
    default:
      return "running";
  }
};

/**
 * Follows the progress of one scan. `onTerminal` runs one time, when the scan completes, fails or
 * is canceled.
 */
export const useLiveProgress = (
  scanId: string,
  initial: LiveProgress,
  onTerminal: (phase: ScanPhase) => void,
): LiveProgress => {
  const [progress, setProgress] = useState(initial);
  const terminalHandler = useRef(onTerminal);
  useEffect(() => {
    terminalHandler.current = onTerminal;
  });
  useEffect(() => {
    let stopped = false;
    let received = false;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    // A poll in flight when the socket recovers must not start the next poll.
    let pollingActive = false;
    let delay = POLL_INTERVAL_MS;
    const close = { current: (): void => undefined };
    const finish = (phase: ScanPhase): void => {
      if (!stopped) {
        stopped = true;
        clearTimeout(pollTimer);
        close.current();
        terminalHandler.current(phase);
      }
    };
    const poll = async (): Promise<void> => {
      const state = await pollScanState({ data: { scanId } }).catch(() => null);
      if (stopped || !pollingActive) {
        return;
      }
      if (state !== null && state.ok) {
        const phase = phaseOfStatus(state.data.status);
        setProgress((current) => ({
          ...current,
          phase: current.phase === "starting" && phase === "queued" ? current.phase : phase,
          queuePosition: state.data.queue_position,
          error: state.data.error_message,
          polling: true,
        }));
        if (terminal(phase)) {
          finish(phase);
          return;
        }
      }
      polls += 1;
      delay = nextPollDelay(state, polls, delay);
      pollTimer = setTimeout(() => void poll(), delay);
    };
    /** The socket works again: the hook stops polling. */
    const stopPolling = (): void => {
      if (pollingActive) {
        pollingActive = false;
        clearTimeout(pollTimer);
        pollTimer = undefined;
        setProgress((current) => ({ ...current, polling: false }));
      }
    };
    const startPolling = (): void => {
      if (!pollingActive && !stopped) {
        pollingActive = true;
        pollTimer = setTimeout(() => void poll(), 0);
      }
    };
    const subscription = subscribeToScanProgress({
      url: scanProgressUrl(window.location.origin, scanId),
      onState: (state) => {
        received = true;
        stopPolling();
        setProgress((current) => ({
          ...current,
          phase: state.phase,
          checker: state.checker,
          message: state.message ?? current.message,
          percent: Math.max(current.percent, state.percent ?? 0),
          queuePosition:
            state.phase === "queued" ? (state.queue_position ?? current.queuePosition) : 0,
          error: state.error,
          steps: nextSteps(current.steps, state.checker, state.message),
        }));
        if (terminal(state.phase)) {
          finish(state.phase);
        }
      },
      onConnectionChange: (status) => {
        if (status === "reconnecting") {
          startPolling();
        }
      },
    });
    close.current = subscription.close;
    const grace = setTimeout(() => {
      if (!received) {
        startPolling();
      }
    }, SOCKET_GRACE_MS);
    return () => {
      stopped = true;
      clearTimeout(grace);
      clearTimeout(pollTimer);
      subscription.close();
    };
  }, [scanId]);
  return progress;
};
