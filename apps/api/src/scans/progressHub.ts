/**
 * The program of one scan progress hub: live progress state, WebSocket fan-out,
 * cancel token storage, and cleanup alarms.
 * `ScanProgressHub.ts` connects the program to the Durable Object state.
 */
import {
  applyUpdate,
  initialState,
  isTerminalPhase,
  type ProgressUpdate,
  type ScanProgressState,
  ScanProgressState as ScanProgressStateSchema,
  ServerMessage,
} from "@isagentready/scan-progress/messages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A finished scan keeps its state one day for late subscribers, then the object clears it. */
export const RETENTION_MS = 86_400_000;

/** An unfinished scan keeps its cancel token and state for two days before cleanup. */
export const ORPHAN_RETENTION_MS = 2 * RETENTION_MS;

const STATE_KEY = "state";
const TOKEN_KEY = "cancel-token-hash";

const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(ServerMessage));
const decodeState = Schema.decodeUnknownEffect(ScanProgressStateSchema);

/** One connected subscriber socket. */
export interface ProgressHubSocket<R> {
  readonly send: (text: string) => Effect.Effect<void, never, R>;
  readonly close: (code: number, reason: string) => Effect.Effect<void, never, R>;
}

/** The storage and sockets of one progress hub object. */
interface ProgressHubStorage<R> {
  readonly get: (key: string) => Effect.Effect<unknown, never, R>;
  readonly put: (key: string, value: unknown) => Effect.Effect<void, never, R>;
  readonly getAlarm: Effect.Effect<number | null, never, R>;
  readonly setAlarm: (at: number) => Effect.Effect<void, never, R>;
  readonly deleteAll: Effect.Effect<void, never, R>;
  readonly getWebSockets: Effect.Effect<ReadonlyArray<ProgressHubSocket<R>>, never, R>;
}

/** The RPC and lifecycle handlers of one progress hub. */
interface ProgressHub<R> {
  readonly publish: (scanId: string, update: ProgressUpdate) => Effect.Effect<void, never, R>;
  readonly current: Effect.Effect<ScanProgressState | null, never, R>;
  readonly registerCancelToken: (tokenHash: string) => Effect.Effect<void, never, R>;
  readonly isCancelToken: (tokenHash: string) => Effect.Effect<boolean, never, R>;
  readonly sendInitial: (
    socket: ProgressHubSocket<R>,
    scanId: string,
  ) => Effect.Effect<void, never, R>;
  readonly alarm: Effect.Effect<void, never, R>;
}

export const makeProgressHub = <R>(storage: ProgressHubStorage<R>): ProgressHub<R> => {
  const load = Effect.flatMap(storage.get(STATE_KEY), (value) =>
    value === undefined ? Effect.succeedNone : Effect.option(decodeState(value)),
  );

  const sendTo = (socket: ProgressHubSocket<R>, current: ScanProgressState) =>
    encodeMessage({ type: "state", state: current }).pipe(
      Effect.flatMap((text) => socket.send(text)),
      Effect.andThen(isTerminalPhase(current.phase) ? socket.close(1000, "done") : Effect.void),
      Effect.ignore,
    );

  const publish = (scanId: string, update: ProgressUpdate) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const current = Option.getOrElse(yield* load, () => initialState(scanId, now));
      const next = applyUpdate(current, update, now);
      if (next === undefined) {
        return;
      }
      yield* storage.put(STATE_KEY, next);
      if (isTerminalPhase(next.phase)) {
        yield* storage.setAlarm(now + RETENTION_MS);
      } else if ((yield* storage.getAlarm) === null) {
        yield* storage.setAlarm(now + ORPHAN_RETENTION_MS);
      }
      const sockets = yield* storage.getWebSockets;
      yield* Effect.forEach(sockets, (socket) => sendTo(socket, next), { discard: true });
    });

  return {
    publish,
    current: Effect.map(load, Option.getOrNull),
    registerCancelToken: (tokenHash: string) =>
      Effect.gen(function* () {
        const existing = yield* storage.get(TOKEN_KEY);
        if (existing === undefined) {
          yield* storage.put(TOKEN_KEY, tokenHash);
          if ((yield* storage.getAlarm) === null) {
            const now = yield* Clock.currentTimeMillis;
            yield* storage.setAlarm(now + ORPHAN_RETENTION_MS);
          }
        }
      }),
    isCancelToken: (tokenHash: string) =>
      Effect.map(
        storage.get(TOKEN_KEY),
        // Both values are SHA-256 digests of random tokens. A timing difference
        // shows only how much of a digest matches, which gives no token.
        (stored) => typeof stored === "string" && stored === tokenHash,
      ),
    sendInitial: (socket, scanId) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const current = Option.getOrElse(yield* load, () => initialState(scanId, now));
        yield* sendTo(socket, current);
      }),
    alarm: Effect.gen(function* () {
      const sockets = yield* storage.getWebSockets;
      yield* Effect.forEach(
        sockets,
        (socket) => socket.close(1000, "expired").pipe(Effect.ignore),
        { discard: true },
      );
      yield* storage.deleteAll;
    }),
  };
};
