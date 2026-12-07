import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  applyUpdate,
  initialState,
  isTerminalPhase,
  type ProgressUpdate,
  type ScanProgressState,
  ScanProgressState as ScanProgressStateSchema,
  ServerMessage,
} from "@isagentready/scan-progress/messages";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** A finished scan keeps its state one day for late subscribers, then the object clears it. */
const RETENTION_MS = 86_400_000;

const STATE_KEY = "state";
const TOKEN_KEY = "cancel-token-hash";

const encodeMessage = Schema.encodeEffect(Schema.fromJsonString(ServerMessage));
const decodeState = Schema.decodeUnknownEffect(ScanProgressStateSchema);

/** The scan id of a progress URL: `/api/v1/scans/<id>/progress`. */
export const progressPathScanId = (pathname: string): Option.Option<string> => {
  const match = /^\/api\/v1\/scans\/([0-9a-fA-F-]{36})\/progress$/.exec(pathname);
  return Option.fromNullishOr(match?.[1]).pipe(Option.map(Str.toLowerCase));
};

/**
 * The live progress of one scan. The object name is the scan id. It keeps
 * the latest state and sends it to each WebSocket subscriber. Subscribers
 * use hibernating WebSockets, so an idle object costs nothing. A message
 * from a subscriber changes nothing: only the pipeline publishes.
 *
 * The object also keeps the SHA-256 of the cancel token of the scan.
 */
export class ScanProgressHub extends Cloudflare.DurableObject<
  ScanProgressHub,
  {
    publish: (scanId: string, update: ProgressUpdate) => Effect.Effect<void, never, RuntimeContext>;
    current: () => Effect.Effect<ScanProgressState | null, never, RuntimeContext>;
    registerCancelToken: (tokenHash: string) => Effect.Effect<void, never, RuntimeContext>;
    isCancelToken: (tokenHash: string) => Effect.Effect<boolean, never, RuntimeContext>;
  }
>()("ScanProgressHub") {}

export const ScanProgressHubLive = ScanProgressHub.make(
  Effect.map(Cloudflare.DurableObjectState, (state) =>
    Effect.sync(() => {
      const load = Effect.flatMap(state.storage.get(STATE_KEY), (value) =>
        value === undefined ? Effect.succeedNone : Effect.option(decodeState(value)),
      );

      const sendTo = (socket: Cloudflare.WebSocket, current: ScanProgressState) =>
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
          yield* state.storage.put(STATE_KEY, next);
          if (isTerminalPhase(next.phase)) {
            yield* state.storage.setAlarm(now + RETENTION_MS);
          }
          const sockets = yield* state.getWebSockets();
          yield* Effect.forEach(sockets, (socket) => sendTo(socket, next), { discard: true });
        });

      return {
        publish,
        current: () => Effect.map(load, Option.getOrNull),
        registerCancelToken: (tokenHash: string) =>
          Effect.gen(function* () {
            const existing = yield* state.storage.get(TOKEN_KEY);
            if (existing === undefined) {
              yield* state.storage.put(TOKEN_KEY, tokenHash);
            }
          }),
        isCancelToken: (tokenHash: string) =>
          Effect.map(
            state.storage.get(TOKEN_KEY),
            // Both values are SHA-256 digests of random tokens. A timing difference
            // shows only how much of a digest matches, which gives no token.
            (stored) => typeof stored === "string" && stored === tokenHash,
          ),
        fetch: Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = Option.getOrUndefined(HttpServerRequest.toURL(request));
          const scanId = Option.flatMap(Option.fromNullishOr(url), (parsed) =>
            progressPathScanId(parsed.pathname),
          );
          const now = yield* Clock.currentTimeMillis;
          const [response, socket] = yield* Cloudflare.upgrade();
          const current = Option.getOrElse(yield* load, () =>
            initialState(
              Option.getOrElse(scanId, () => ""),
              now,
            ),
          );
          yield* sendTo(socket, current);
          return response;
        }),
        // Subscribers only listen. Their messages change nothing.
        webSocketMessage: () => Effect.void,
        webSocketClose: (socket: Cloudflare.WebSocket, code: number, reason: string) =>
          socket.close(code === 1005 || code === 1006 ? 1000 : code, reason).pipe(Effect.ignore),
        alarm: () =>
          Effect.gen(function* () {
            const sockets = yield* state.getWebSockets();
            yield* Effect.forEach(
              sockets,
              (socket) => socket.close(1000, "expired").pipe(Effect.ignore),
              {
                discard: true,
              },
            );
            yield* state.storage.deleteAll();
          }),
      };
    }),
  ),
);
