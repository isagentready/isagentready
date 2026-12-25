import * as Cloudflare from "@alchemy.run/cloudflare";
import type { ProgressUpdate, ScanProgressState } from "@isagentready/scan-progress/messages";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { makeProgressHub } from "./scans/progressHub.ts";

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
 * `scans/progressHub.ts` holds the program.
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
      const hub = makeProgressHub({
        get: (key) => state.storage.get(key),
        put: (key, value) => state.storage.put(key, value),
        getAlarm: Effect.map(state.storage.getAlarm(), (alarm) => alarm ?? null),
        setAlarm: (at) => state.storage.setAlarm(at),
        deleteAll: state.storage.deleteAll(),
        getWebSockets: state.getWebSockets(),
      });

      return {
        publish: hub.publish,
        current: () => hub.current,
        registerCancelToken: hub.registerCancelToken,
        isCancelToken: hub.isCancelToken,
        fetch: Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const url = Option.getOrUndefined(HttpServerRequest.toURL(request));
          const scanId = Option.flatMap(Option.fromNullishOr(url), (parsed) =>
            progressPathScanId(parsed.pathname),
          );
          const [response, socket] = yield* Cloudflare.upgrade();
          yield* hub.sendInitial(
            socket,
            Option.getOrElse(scanId, () => ""),
          );
          return response;
        }),
        // Subscribers only listen. Their messages change nothing.
        webSocketMessage: () => Effect.void,
        webSocketClose: (socket: Cloudflare.WebSocket, code: number, reason: string) =>
          socket.close(code === 1005 || code === 1006 ? 1000 : code, reason).pipe(Effect.ignore),
        alarm: () => hub.alarm,
      };
    }),
  ),
);
