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
import type { ScanState } from "@isagentready/scan-page/model";
import { useEffect, useRef, useState } from "react";
import type { ApiResult } from "../../server/api-client.ts";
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

/** An open socket that sends no update for this long falls back to polling. */
export const SOCKET_SILENCE_MS = 30_000;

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

/** The polling mode: fallback replaces live progress; probe checks only for a terminal state. */
type PollMode = "fallback" | "probe";

/** The server function that gives the state of a scan. */
export type PollScanState = (input: {
  readonly data: { readonly scanId: string };
}) => Promise<ApiResult<ScanState>>;

/**
 * Follows the progress of one scan. `onTerminal` runs one time, when the scan completes, fails or
 * is canceled.
 */
export const useLiveProgress = (
  scanId: string,
  initial: LiveProgress,
  onTerminal: (phase: ScanPhase) => void,
  /** Asks the state of the scan. A page scan has an endpoint of its own. */
  pollState: PollScanState = pollScanState,
): LiveProgress => {
  const [progress, setProgress] = useState(initial);
  const terminalHandler = useRef(onTerminal);
  const pollHandler = useRef(pollState);
  useEffect(() => {
    terminalHandler.current = onTerminal;
    pollHandler.current = pollState;
  });
  useEffect(() => {
    let stopped = false;
    let silenceTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    // The chain of polls that runs now, or `null` while the socket works.
    let activeChain: { readonly id: symbol; readonly mode: PollMode } | null = null;
    let delay = POLL_INTERVAL_MS;
    const close = { current: (): void => undefined };
    const finish = (phase: ScanPhase): void => {
      if (!stopped) {
        stopped = true;
        activeChain = null;
        clearTimeout(silenceTimer);
        clearTimeout(pollTimer);
        close.current();
        terminalHandler.current(phase);
      }
    };
    const poll = async (chain: symbol, mode: PollMode): Promise<void> => {
      const state = await pollHandler.current({ data: { scanId } }).catch(() => null);
      // The socket recovered while this poll was in flight, so its chain ended. The socket can
      // drop again before this answer comes: then a new chain asks for the state.
      if (stopped || activeChain === null || chain !== activeChain.id) {
        return;
      }
      if (state !== null && state.ok) {
        const phase = phaseOfStatus(state.data.status);
        if (mode === "fallback") {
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
        } else if (terminal(phase)) {
          setProgress((current) => ({
            ...current,
            phase,
            error: state.data.error_message,
          }));
          finish(phase);
          return;
        }
      }
      polls += 1;
      delay = nextPollDelay(state, polls, delay);
      pollTimer = setTimeout(() => void poll(chain, mode), delay);
    };
    /** The socket works again: the hook stops polling. */
    const stopPolling = (): void => {
      if (activeChain !== null) {
        const wasFallback = activeChain.mode === "fallback";
        activeChain = null;
        clearTimeout(pollTimer);
        pollTimer = undefined;
        if (wasFallback) {
          setProgress((current) => ({ ...current, polling: false }));
        }
      }
    };
    const startPolling = (mode: PollMode): void => {
      if (stopped) {
        return;
      }
      if (activeChain !== null && (activeChain.mode === mode || activeChain.mode === "fallback")) {
        return;
      }
      clearTimeout(silenceTimer);
      silenceTimer = undefined;
      clearTimeout(pollTimer);
      const id = Symbol("polls");
      activeChain = { id, mode };
      pollTimer = setTimeout(() => void poll(id, mode), 0);
    };
    const armSilence = (ms: number, mode: PollMode): void => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => startPolling(mode), ms);
    };
    const subscription = subscribeToScanProgress({
      url: scanProgressUrl(window.location.origin, scanId),
      onState: (state) => {
        clearTimeout(silenceTimer);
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
          steps: state.steps,
        }));
        if (terminal(state.phase)) {
          finish(state.phase);
        } else {
          armSilence(SOCKET_SILENCE_MS, "probe");
        }
      },
      onConnectionChange: (status) => {
        if (status === "reconnecting") {
          startPolling("fallback");
        }
      },
    });
    close.current = subscription.close;
    armSilence(SOCKET_GRACE_MS, "fallback");
    return () => {
      stopped = true;
      clearTimeout(silenceTimer);
      clearTimeout(pollTimer);
      subscription.close();
    };
  }, [scanId]);
  return progress;
};
