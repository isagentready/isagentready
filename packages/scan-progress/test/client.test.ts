import { describe, expect, it } from "@effect/vitest";
import {
  type ConnectionStatus,
  parseServerMessage,
  type ScanProgressState as ClientState,
  scanProgressUrl,
  type SocketLike,
  subscribeToScanProgress,
} from "../src/client.ts";
import type { ScanProgressState as ServerState } from "../src/messages.ts";

// The client declares its own types, because it must not import Effect.
// These two assignments fail the type check when the two types drift apart.
const serverToClient = (state: ServerState): ClientState => state;
const clientToServer = (state: ClientState): ServerState => state;

class FakeSocket implements SocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  closed: { readonly code: number | undefined; readonly reason: string | undefined } | undefined;

  constructor(readonly url: string) {}

  close = (code?: number, reason?: string): void => {
    this.closed = { code, reason };
  };

  open = (): void => this.onopen?.({});

  send = (state: Partial<ClientState> & { readonly sequence: number }): void =>
    this.onmessage?.({ data: JSON.stringify({ type: "state", state: { ...base, ...state } }) });

  drop = (): void => this.onclose?.({});
}

const base: ClientState = {
  scan_id: "scan-1",
  phase: "running",
  checker: null,
  message: null,
  percent: null,
  error: null,
  queue_position: null,
  steps: {},
  sequence: 0,
  updated_at: 1,
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const harness = () => {
  const sockets: Array<FakeSocket> = [];
  const states: Array<ClientState> = [];
  const statuses: Array<ConnectionStatus> = [];
  const timers: Array<{ readonly run: () => void; readonly delay: number; cancelled: boolean }> =
    [];
  const subscription = subscribeToScanProgress({
    url: "wss://example.test/api/v1/scans/scan-1/progress",
    onState: (state) => states.push(state),
    onConnectionChange: (status) => statuses.push(status),
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    initialDelayMs: 100,
    maxDelayMs: 350,
    schedule: (run, delay) => {
      const timer = { run, delay, cancelled: false };
      timers.push(timer);
      return () => {
        timer.cancelled = true;
      };
    },
  });
  const socket = (index: number): FakeSocket => {
    const found = sockets[index];
    expect(found).toBeDefined();
    return found ?? new FakeSocket("missing");
  };
  return { sockets, states, statuses, timers, subscription, socket };
};

describe("scanProgressUrl", () => {
  it("uses wss for https and ws for http", () => {
    expect(scanProgressUrl("https://isagentready.com", "a b")).toBe(
      "wss://isagentready.com/api/v1/scans/a%20b/progress",
    );
    expect(scanProgressUrl("http://localhost:1337/x", "id")).toBe(
      "ws://localhost:1337/api/v1/scans/id/progress",
    );
  });
});

describe("parseServerMessage", () => {
  it("accepts a state message and refuses other input", async () => {
    expect(await parseServerMessage(JSON.stringify({ type: "state", state: base }))).toEqual(base);
    expect(await parseServerMessage("not json")).toBeUndefined();
    expect(await parseServerMessage(JSON.stringify({ type: "other" }))).toBeUndefined();
    expect(
      await parseServerMessage(JSON.stringify({ type: "state", state: { ...base, phase: "x" } })),
    ).toBeUndefined();
    expect(
      await parseServerMessage(JSON.stringify({ type: "state", state: { ...base, percent: 1.5 } })),
    ).toBeUndefined();
    expect(
      await parseServerMessage(
        JSON.stringify({ type: "state", state: { ...base, queue_position: "2" } }),
      ),
    ).toBeUndefined();
    const queued = { ...base, phase: "queued", queue_position: 2 };
    expect(await parseServerMessage(JSON.stringify({ type: "state", state: queued }))).toEqual(
      queued,
    );
    const withSteps = {
      ...base,
      checker: "discovery",
      steps: { structured_data: "done", semantics: "error", discovery: "active" },
    };
    expect(await parseServerMessage(JSON.stringify({ type: "state", state: withSteps }))).toEqual(
      withSteps,
    );
    const { steps: _omitted, ...legacy } = base;
    expect(await parseServerMessage(JSON.stringify({ type: "state", state: legacy }))).toEqual(
      base,
    );
    expect(
      await parseServerMessage(
        JSON.stringify({
          type: "state",
          state: { ...base, steps: { discovery: "done", semantics: "skipped" } },
        }),
      ),
    ).toEqual({ ...base, steps: { discovery: "done" } });
    expect(
      await parseServerMessage(JSON.stringify({ type: "state", state: { ...base, steps: [] } })),
    ).toBeUndefined();
    expect(await parseServerMessage(new Uint8Array([1]))).toBeUndefined();
  });

  it("keeps the client type equal to the server schema type", () => {
    expect(clientToServer(serverToClient(base))).toEqual(base);
  });
});

describe("subscribeToScanProgress", () => {
  it("delivers states in order and ignores an older sequence", async () => {
    const { states, socket } = harness();
    socket(0).open();
    socket(0).send({ sequence: 2, percent: 30 });
    socket(0).send({ sequence: 1, percent: 10 });
    socket(0).send({ sequence: 3, percent: 50 });
    await flush();
    expect(states.map((state) => state.percent)).toEqual([30, 50]);
  });

  it("reconnects with a doubling delay up to the maximum", async () => {
    const { sockets, timers, statuses, socket } = harness();
    socket(0).drop();
    expect(timers.map((timer) => timer.delay)).toEqual([100]);
    timers[0]?.run();
    socket(1).drop();
    timers[1]?.run();
    socket(2).drop();
    timers[2]?.run();
    socket(3).drop();
    expect(timers.map((timer) => timer.delay)).toEqual([100, 200, 350, 350]);
    expect(sockets).toHaveLength(4);
    expect(statuses.slice(0, 3)).toEqual(["connecting", "reconnecting", "connecting"]);

    // A received state resets the delay.
    timers[3]?.run();
    socket(4).send({ sequence: 1 });
    await flush();
    socket(4).drop();
    expect(timers[4]?.delay).toBe(100);
  });

  it("stops after a terminal state and closes the socket", async () => {
    const { sockets, timers, statuses, socket } = harness();
    socket(0).send({ sequence: 5, phase: "completed", percent: 100 });
    await flush();
    expect(socket(0).closed).toEqual({ code: 1000, reason: "done" });
    socket(0).drop();
    expect(timers).toHaveLength(0);
    expect(sockets).toHaveLength(1);
    expect(statuses.at(-1)).toBe("closed");
  });

  it("stops each reconnect after close", () => {
    const { sockets, timers, subscription, socket } = harness();
    socket(0).drop();
    subscription.close();
    expect(timers[0]?.cancelled).toBe(true);
    timers[0]?.run();
    expect(sockets).toHaveLength(1);
  });
});
