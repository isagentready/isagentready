/**
 * The browser client of the live scan progress. It imports no Effect, so a
 * page bundle stays small. `messages.ts` holds the server schema; a test
 * checks that the types here accept every value of that schema.
 *
 * ```ts
 * const subscription = subscribeToScanProgress({
 *   url: scanProgressUrl(window.location.origin, scanId),
 *   onState: (state) => render(state),
 * });
 * // Later, for example when the page unmounts:
 * subscription.close();
 * ```
 *
 * The client opens one WebSocket. The server sends the current state at once
 * and then each change. When the connection drops before the scan is
 * finished, the client connects again after a delay that doubles up to a
 * maximum. After a terminal state (`completed`, `failed`, `canceled`) the
 * client closes the socket and stops.
 */

export type ScanPhase = "queued" | "starting" | "running" | "completed" | "failed" | "canceled";

export type StepStatus = "active" | "done" | "error";

export interface ScanProgressState {
  readonly scan_id: string;
  readonly phase: ScanPhase;
  readonly checker: string | null;
  readonly message: string | null;
  readonly percent: number | null;
  readonly error: string | null;
  /** The place of a queued scan in the scanner queue. 1 is next. */
  readonly queue_position: number | null;
  /** The latest known status of each checker, keyed by checker id. */
  readonly steps: Readonly<Record<string, StepStatus>>;
  readonly sequence: number;
  readonly updated_at: number;
}

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "closed";

/** The part of the browser `WebSocket` that the client uses. */
export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  close: (code?: number, reason?: string) => void;
}

export interface SubscribeOptions {
  /** The WebSocket URL. `scanProgressUrl` builds it. */
  readonly url: string;
  /** Receives each new state, in order. */
  readonly onState: (state: ScanProgressState) => void;
  /** Receives each change of the connection. */
  readonly onConnectionChange?: (status: ConnectionStatus) => void;
  /** Opens a socket. The default is the global `WebSocket`. */
  readonly createSocket?: (url: string) => SocketLike;
  /** The first reconnect delay. Default 1 000 ms. */
  readonly initialDelayMs?: number;
  /** The longest reconnect delay. Default 30 000 ms. */
  readonly maxDelayMs?: number;
  /** Runs a callback after a delay and returns a cancel function. The default uses `setTimeout`. */
  readonly schedule?: (callback: () => void, delayMs: number) => () => void;
}

export interface ScanProgressSubscription {
  /** Closes the socket and stops each reconnect. */
  readonly close: () => void;
}

const phases: ReadonlyArray<string> = [
  "queued",
  "starting",
  "running",
  "completed",
  "failed",
  "canceled",
];

const terminal: ReadonlyArray<string> = ["completed", "failed", "canceled"];

const stepStatuses: ReadonlyArray<string> = ["active", "done", "error"];

/** The WebSocket URL of the progress of one scan, for an `http` or `https` origin. */
export const scanProgressUrl = (origin: string, scanId: string): string => {
  const url = new URL(`/api/v1/scans/${encodeURIComponent(scanId)}/progress`, origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNullableString = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const isPhase = (value: unknown): value is ScanPhase =>
  typeof value === "string" && phases.includes(value);

const isInteger = (value: unknown): value is number => Number.isInteger(value);

const isStepStatus = (value: unknown): value is StepStatus =>
  typeof value === "string" && stepStatuses.includes(value);

const parseSteps = (value: unknown): Readonly<Record<string, StepStatus>> | undefined => {
  if (value === undefined) {
    return {};
  }
  if (!isRecord(value)) {
    return undefined;
  }
  const steps: Record<string, StepStatus> = {};
  for (const [checker, status] of Object.entries(value)) {
    if (
      isStepStatus(status) &&
      checker !== "__proto__" &&
      checker !== "constructor" &&
      checker !== "prototype"
    ) {
      steps[checker] = status;
    }
  }
  return steps;
};

/** The check of each field of a state. */
const fieldChecks: Readonly<
  Record<Exclude<keyof ScanProgressState, "steps">, (value: unknown) => boolean>
> = {
  scan_id: (value) => typeof value === "string",
  phase: isPhase,
  checker: isNullableString,
  message: isNullableString,
  percent: (value) => value === null || isInteger(value),
  error: isNullableString,
  queue_position: (value) => value === null || isInteger(value),
  sequence: isInteger,
  updated_at: isInteger,
};

const isState = (
  value: Readonly<Record<string, unknown>>,
): value is Omit<ScanProgressState, "steps"> & Readonly<Record<string, unknown>> =>
  Object.entries(fieldChecks).every(([key, check]) => check(value[key]));

const toState = (value: unknown): ScanProgressState | undefined => {
  if (!isRecord(value) || value["type"] !== "state") {
    return undefined;
  }
  const state = value["state"];
  if (!isRecord(state) || !isState(state)) {
    return undefined;
  }
  const steps = parseSteps(state["steps"]);
  if (steps === undefined) {
    return undefined;
  }
  return {
    scan_id: state.scan_id,
    phase: state.phase,
    checker: state.checker,
    message: state.message,
    percent: state.percent,
    error: state.error,
    queue_position: state.queue_position,
    steps,
    sequence: state.sequence,
    updated_at: state.updated_at,
  };
};

/**
 * Reads one server message. It returns `undefined` for a message that is not
 * a state message, so a newer server can add message types.
 */
export const parseServerMessage = (data: unknown): Promise<ScanProgressState | undefined> =>
  typeof data === "string"
    ? Promise.resolve(data)
        .then((text): unknown => JSON.parse(text))
        .then(toState, () => undefined)
    : Promise.resolve(undefined);

const defaultSchedule = (callback: () => void, delayMs: number): (() => void) => {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
};

/** The global `WebSocket` behind the `SocketLike` handlers. */
const defaultSocket = (url: string): SocketLike => {
  const ws = new WebSocket(url);
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    close: (code, reason) => ws.close(code, reason),
  };
  ws.addEventListener("open", (event) => socket.onopen?.(event));
  ws.addEventListener("message", (event) => socket.onmessage?.({ data: event.data }));
  ws.addEventListener("close", (event) => socket.onclose?.(event));
  ws.addEventListener("error", (event) => socket.onerror?.(event));
  return socket;
};

/** Subscribes to the progress of one scan. See the module comment. */
export const subscribeToScanProgress = (options: SubscribeOptions): ScanProgressSubscription => {
  const createSocket = options.createSocket ?? defaultSocket;
  const schedule = options.schedule ?? defaultSchedule;
  const initialDelayMs = options.initialDelayMs ?? 1_000;
  const maxDelayMs = options.maxDelayMs ?? 30_000;
  const notify = options.onConnectionChange ?? (() => undefined);

  let socket: SocketLike | undefined;
  let cancelTimer: (() => void) | undefined;
  let attempt = 0;
  let lastSequence = -1;
  let stopped = false;

  const stop = (): void => {
    stopped = true;
    cancelTimer?.();
    cancelTimer = undefined;
    const current = socket;
    socket = undefined;
    if (current !== undefined) {
      current.onclose = null;
      current.close(1000, "done");
    }
    notify("closed");
  };

  const reconnect = (): void => {
    if (stopped) {
      return;
    }
    const delay = Math.min(maxDelayMs, initialDelayMs * 2 ** attempt);
    attempt += 1;
    notify("reconnecting");
    cancelTimer = schedule(connect, delay);
  };

  const receive = (state: ScanProgressState | undefined): void => {
    if (stopped || state === undefined || state.sequence <= lastSequence) {
      return;
    }
    lastSequence = state.sequence;
    attempt = 0;
    options.onState(state);
    if (terminal.includes(state.phase)) {
      stop();
    }
  };

  const connect = (): void => {
    cancelTimer = undefined;
    if (stopped) {
      return;
    }
    notify("connecting");
    const current = createSocket(options.url);
    socket = current;
    current.onopen = () => notify("open");
    current.onmessage = (event) => {
      void parseServerMessage(event.data).then(receive);
    };
    current.onerror = () => undefined;
    current.onclose = () => {
      if (socket === current) {
        socket = undefined;
        reconnect();
      }
    };
  };

  connect();
  return { close: stop };
};
