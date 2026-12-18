/**
 * The owner monitoring reads of the MCP endpoint and the modern event
 * methods. Port of `with_monitoring_site/3`, the monitoring clauses of
 * `dispatch_tool/4` and `event_result/1,2` of `McpController`.
 *
 * The management token comes only from the `Authorization` header. The
 * token check and the event rules are those of `packages/monitoring`.
 * `events/subscribe` verifies the callback URL through the outbound
 * transport of the purpose `callback_check` and stores the subscription. A
 * deployment without the monitoring secrets or the transport answers a
 * request that passes the checks of Phoenix with the generic event error.
 *
 * Each id passes `Ecto.UUID.cast/1` first, so an id in upper case finds its
 * row, as in Phoenix.
 */
import type { QueryError } from "@isagentready/db/Errors";
import type { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { CallbackRejected, NotFound, StateConflict } from "@isagentready/monitoring/Errors";
import {
  checkSubscribe,
  listEvents,
  subscribe,
  type SubscriptionRejected,
  unsubscribe,
} from "@isagentready/monitoring/McpSubscriptions";
import { serializePolicy, serializeRun } from "@isagentready/monitoring/Serializer";
import { authorizeManagementToken } from "@isagentready/monitoring/Sites";
import * as Arr from "effect/Array";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { isUnavailable, withOutbound, withSecrets } from "../monitoring/runtime.ts";
import { castUuid } from "./inputValidator.ts";
import { type Fields, isFields, type RpcError } from "./protocol.ts";
import { toolError, toolJson } from "./results.ts";

const INVALID_CREDENTIALS = "Monitoring credentials are invalid.";

/** `with_monitoring_site/3`: the current site of the token, or the credentials error. */
const withSite = <R>(
  siteId: unknown,
  token: string,
  read: (siteId: string) => Effect.Effect<Fields, QueryError, R>,
): Effect.Effect<Fields, QueryError, Monitoring | R> =>
  token === ""
    ? Effect.succeed(toolError(INVALID_CREDENTIALS))
    : authorizeManagementToken({
        siteId: castUuid(siteId) ?? siteId,
        token,
        requirement: "current",
      }).pipe(
        Effect.flatMap(({ site }) => read(site.id)),
        Effect.catchTag("@isagentready/monitoring/NotFound", () =>
          Effect.succeed(toolError(INVALID_CREDENTIALS)),
        ),
      );

const history = (siteId: string, args: Fields) =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const limit = typeof args["limit"] === "number" ? args["limit"] : 25;
    const beforeId = castUuid(args["before"]);
    const before =
      beforeId === undefined ? Option.none() : yield* monitoring.getRun(siteId, beforeId);
    if (args["before"] !== undefined && args["before"] !== null && Option.isNone(before)) {
      return toolError("The history cursor is invalid.");
    }
    const runs = yield* monitoring.listRuns(siteId, {
      limit: Math.max(1, Math.min(limit, 100)),
      before: Option.getOrUndefined(before),
    });
    return toolJson({ runs: Arr.map(runs, serializeRun) });
  });

const diff = (siteId: string, runId: unknown) =>
  Effect.gen(function* () {
    const id = castUuid(runId);
    const run = id === undefined ? Option.none() : yield* (yield* Monitoring).getRun(siteId, id);
    if (Option.isNone(run)) {
      return toolError(INVALID_CREDENTIALS);
    }
    return isFields(run.value.result)
      ? toolJson(run.value.result)
      : toolError("Monitoring result is not available.");
  });

const policy = (siteId: string) =>
  Effect.map(
    Effect.flatMap(Effect.service(Monitoring), (monitoring) => monitoring.currentPolicy(siteId)),
    (current) =>
      Option.match(current, {
        onNone: () => toolError("No monitoring policy is available."),
        onSome: (row) => toolJson(serializePolicy(row)),
      }),
  );

const status = (siteId: string) =>
  Effect.map(
    Effect.flatMap(Effect.service(Monitoring), (monitoring) => monitoring.latestRun(siteId)),
    (latest) =>
      Option.match(latest, {
        onNone: () => toolError("No monitoring run is available."),
        // `run.result || Serializer.run(run)`
        onSome: (run) =>
          toolJson(run.result === null || run.result === false ? serializeRun(run) : run.result),
      }),
  );

/** The monitoring clauses of `dispatch_tool/4`. */
export const monitoringTool = (
  name: string,
  args: Fields,
  token: string,
): Effect.Effect<Fields, QueryError, Monitoring> => {
  switch (name) {
    case "get_monitoring_history":
      return withSite(args["site_id"], token, (siteId) => history(siteId, args));
    case "get_monitoring_diff":
      return withSite(args["site_id"], token, (siteId) => diff(siteId, args["run_id"]));
    case "get_monitoring_policy":
      return withSite(args["site_id"], token, policy);
    default:
      return withSite(args["site_id"], token, status);
  }
};

type EventFailure = NotFound | SubscriptionRejected | CallbackRejected | StateConflict;

type EventOutcome =
  | { readonly _tag: "Result"; readonly result: Fields }
  | { readonly _tag: "Error"; readonly error: RpcError };

const eventError = (code: number, message: string, data?: unknown): EventOutcome => ({
  _tag: "Error",
  error: data === undefined ? { code, message } : { code, message, data },
});

/** `callback_reason/1` of Phoenix: each other reason is `connection_refused`. */
const CALLBACK_REASONS: Readonly<Record<string, string>> = {
  http_4xx: "http_4xx",
  http_5xx: "http_5xx",
  timeout: "timeout",
  tls_error: "tls_error",
  challenge_failed: "challenge_failed",
  connection_refused: "connection_refused",
  invalid_scheme: "connection_refused",
};

/** The answer of each reason of `SubscriptionRejected` and `StateConflict`. */
const REASON_ERRORS: Readonly<Record<string, (params: unknown) => EventOutcome>> = {
  invalid_params: () => eventError(-32_602, "Invalid event parameters"),
  event_not_found: () => eventError(-32_011, "Event not found", { kind: "event" }),
  unsupported_delivery: (params) => {
    const delivery = isFields(params) ? params["delivery"] : undefined;
    return eventError(-32_014, "Unsupported delivery mode", {
      feature: "deliveryMode",
      value: isFields(delivery) ? (delivery["mode"] ?? null) : null,
    });
  },
  subscription_limit: () =>
    eventError(-32_013, "Subscription limit reached", { limit: "subscriptions" }),
};

const genericEventError = (): EventOutcome =>
  eventError(-32_603, "Event request could not be completed");

/** `event_result/1,2` for the errors of `packages/monitoring`. */
const eventFailure = (
  error: { readonly _tag: string; readonly reason?: string },
  params: unknown,
): EventOutcome => {
  const reason = error.reason ?? "";
  if (error._tag === "@isagentready/monitoring/NotFound") {
    return eventError(-32_012, INVALID_CREDENTIALS);
  }
  if (error._tag === "@isagentready/monitoring/CallbackRejected") {
    return eventError(-32_015, "Callback verification failed", {
      reason: CALLBACK_REASONS[reason] ?? "connection_refused",
    });
  }
  return (REASON_ERRORS[reason] ?? genericEventError)(params);
};

/**
 * `events/subscribe`: the checks of Phoenix, then the callback check and the
 * write. Without the secrets or the transport, a request that passes the
 * checks gets the generic event error (`undefined`).
 */
const subscribeEvent = (
  params: unknown,
  token: string,
): Effect.Effect<
  Fields | undefined,
  EventFailure | QueryError,
  Monitoring | McpEvents | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    yield* checkSubscribe({ params, token });
    const result = yield* withSecrets(withOutbound("callback_check", subscribe({ params, token })));
    return isUnavailable(result) ? undefined : result;
  });

/** Normalizes `arguments.site_id` with `Ecto.UUID.cast/1`, keeping invalid shapes untouched. */
const castEventSiteId = (params: unknown): unknown => {
  if (!isFields(params) || !isFields(params["arguments"])) {
    return params;
  }
  const args = params["arguments"];
  const cast = castUuid(args["site_id"]);
  return cast === undefined ? params : { ...params, arguments: { ...args, site_id: cast } };
};

/** `events/list`, `events/subscribe` and `events/unsubscribe` of the modern protocol. */
export const eventMethod = (
  method: string,
  params: unknown,
  token: string,
): Effect.Effect<EventOutcome, QueryError, Monitoring | McpEvents | SecureRandom.SecureRandom> => {
  const normalized = castEventSiteId(params);
  const calls: Readonly<
    Record<
      string,
      Effect.Effect<
        Fields | undefined,
        EventFailure | QueryError,
        Monitoring | McpEvents | SecureRandom.SecureRandom
      >
    >
  > = {
    "events/list": listEvents({ token, cursor: isFields(params) ? params["cursor"] : undefined }),
    "events/unsubscribe": unsubscribe({ params: normalized, token }),
    "events/subscribe": subscribeEvent(normalized, token),
  };
  const call = calls[method] ?? Effect.undefined;
  return call.pipe(
    Effect.map((result): EventOutcome =>
      result === undefined ? genericEventError() : { _tag: "Result", result },
    ),
    Effect.catchTags({
      "@isagentready/monitoring/NotFound": (error) => Effect.succeed(eventFailure(error, params)),
      "@isagentready/monitoring/SubscriptionRejected": (error) =>
        Effect.succeed(eventFailure(error, params)),
      "@isagentready/monitoring/CallbackRejected": (error) =>
        Effect.succeed(eventFailure(error, params)),
      "@isagentready/monitoring/StateConflict": (error) =>
        Effect.succeed(eventFailure(error, params)),
    }),
  );
};
