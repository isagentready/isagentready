/**
 * The handlers of the monitoring API. Ports of the `SiteController`,
 * `PolicyController`, `HistoryController` and `ChannelController` of
 * `IsagentreadyWeb.Api.V1.Monitoring`.
 *
 * Each handler is thin: the rules live in `packages/monitoring`. The token
 * check is `authorizeManagementToken` (`any` for `verify`, `current` for the
 * other private routes). Each failure of the check is the same `404`
 * problem. Each id passes `Ecto.UUID.cast/1` first, so an id in upper case
 * finds its row.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoredSiteRow } from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import type { SiteActor } from "@isagentready/monitoring/Actors";
import {
  createChannel,
  deleteChannel,
  requestRecovery,
  rotateWebhookSecret,
} from "@isagentready/monitoring/Channels";
import {
  serializeChannel,
  serializePolicy,
  serializeRun,
  serializeSite,
  statusPayload,
} from "@isagentready/monitoring/Serializer";
import {
  authorizeManagementToken,
  createClaim,
  createPolicy,
  deleteSite,
  getRun,
  listRuns,
  runStatusCode,
  updateSite,
} from "@isagentready/monitoring/Sites";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import { castUuid } from "../../mcp/inputValidator.ts";
import { channelDetails, policyDetails } from "../../monitoring/details.ts";
import { checkRecoveryLimit, monitoringLimits } from "../../monitoring/limits.ts";
import { type MonitoringMessage, MonitoringJobs, now } from "../../monitoring/messages.ts";
import {
  isUnavailable,
  type MonitoringBaseServices,
  monitoringUnavailable,
  type Unavailable,
  withOutbound,
  withRuntime,
  withSecrets,
} from "../../monitoring/runtime.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { readParams } from "../frame/body.ts";
import { bearerToken } from "../frame/monitoringAuth.ts";
import { jsonResponse, problem, requestPath } from "../frame/problem.ts";
import { quotaHeaders } from "../frame/rateLimit.ts";
import type { GroupLayer } from "../services.ts";

type Response = HttpServerResponse.HttpServerResponse;

const currentPath = Effect.map(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
  requestPath(request.url),
);

const failure = (status: number, code: string) =>
  Effect.map(currentPath, (path) => problem(path, status, code));

const unavailable = Effect.map(currentPath, monitoringUnavailable);

/** The id as `Ecto.UUID.cast/1` gives it, or the raw value for a later refusal. */
const cast = (value: unknown): unknown => castUuid(value) ?? value;

/** `MonitoringAuth`: the site and the actor of the bearer token, or `None`. */
const authorize = (
  siteId: string,
  requirement: "any" | "current",
): Effect.Effect<
  Option.Option<{ readonly site: MonitoredSiteRow; readonly actor: SiteActor }>,
  QueryError,
  Monitoring | HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    return yield* authorizeManagementToken({
      siteId: cast(siteId),
      token: bearerToken(request.headers["authorization"]),
      requirement,
    }).pipe(
      Effect.asSome,
      Effect.catchTag("@isagentready/monitoring/NotFound", () => Effect.succeedNone),
    );
  });

/** Runs `handler` for an authorized site, or answers the `404` problem of the plug. */
const authorized = <E, R>(
  siteId: string,
  requirement: "any" | "current",
  handler: (found: {
    readonly site: MonitoredSiteRow;
    readonly actor: SiteActor;
  }) => Effect.Effect<Response, E, R>,
): Effect.Effect<Response, never, R | Monitoring | HttpServerRequest.HttpServerRequest> =>
  Effect.flatMap(
    authorize(siteId, requirement),
    (found): Effect.Effect<Response, E, R | HttpServerRequest.HttpServerRequest> =>
      Option.isNone(found) ? failure(404, "not_found") : handler(found.value),
  ).pipe(Effect.orDie);

/** The answer of a handler that needs a service of the runtime. */
const orUnavailable = <E, R>(
  effect: Effect.Effect<Response | Unavailable, E, R>,
): Effect.Effect<Response, E, R | HttpServerRequest.HttpServerRequest> =>
  Effect.filterOrElse(
    effect,
    (result): result is Response => !isUnavailable(result),
    () => unavailable,
  );

/** `Serializer.site/1` of a preloaded site. */
const siteBody = (site: MonitoredSiteRow) =>
  Effect.gen(function* () {
    const website = yield* (yield* Scanning).getWebsite(site.website_id);
    const channels = yield* (yield* Monitoring).channels(site.id);
    return serializeSite(
      site,
      Option.match(website, { onNone: () => "", onSome: (row) => row.domain }),
      channels,
    );
  });

/** Sends one message to the monitoring queue. A failure only logs: the caller has its own recovery. */
const sendQuietly = (message: MonitoringMessage) =>
  Effect.flatMap(Effect.service(MonitoringJobs), (jobs) => jobs.send([now(message)])).pipe(
    Effect.catchTag("@isagentready/api/JobSendFailed", () =>
      Effect.logWarning("Monitoring queue message not sent").pipe(
        Effect.annotateLogs({ tag: message._tag }),
      ),
    ),
  );

/** `parse_limit/1` of `HistoryController`. */
const parseLimit = (value: unknown): number => {
  if (value === undefined || value === null) {
    return 25;
  }
  const text = typeof value === "number" || typeof value === "string" ? String(value) : "";
  if (!/^[+-]?\d+$/u.test(text)) {
    return 25;
  }
  const limit = Number(text);
  return limit > 0 ? Math.min(limit, 100) : 25;
};

const createSite = Effect.gen(function* () {
  const params = yield* readParams;
  if (!("url" in params)) {
    return yield* failure(400, "bad_request");
  }
  const claim = yield* withSecrets(
    Effect.result(
      createClaim({
        url: params["url"],
        locale: "locale" in params ? params["locale"] : "en",
      }),
    ),
  );
  if (isUnavailable(claim)) {
    return yield* unavailable;
  }
  if (claim._tag === "Failure") {
    const error = claim.failure;
    if (error._tag === "@isagentready/monitoring/StateConflict") {
      return yield* failure(
        409,
        error.reason === "claim_pending" ? "claim_pending" : "domain_already_monitored",
      );
    }
    return error._tag === "@isagentready/monitoring/InvalidInput"
      ? yield* failure(422, "validation_error")
      : yield* Effect.die(error);
  }
  const { site, domain, managementToken, proofUrl, challenge } = claim.success;
  return jsonResponse(
    {
      site: serializeSite(site, domain, []),
      management_token: managementToken,
      proof_url: proofUrl,
      challenge,
    },
    { status: 201 },
  );
});

const verifySite = (siteId: string) =>
  authorized(siteId, "any", ({ site }) =>
    Effect.gen(function* () {
      const sent = yield* withRuntime(
        Effect.flatMap(Effect.service(MonitoringJobs), (jobs) =>
          Effect.result(jobs.send([now({ _tag: "Recheck", siteId: site.id, attempt: 1 })])),
        ),
      );
      return isUnavailable(sent) || sent._tag === "Failure"
        ? yield* failure(503, "queue_unavailable")
        : jsonResponse({ status: "verification_queued" }, { status: 202 });
    }),
  );

/** The recovery e-mail of a site, as a queue message with `attempt: 1`. */
const recoverySend = (siteId: unknown) =>
  Effect.flatMap(requestRecovery(siteId), (message) =>
    message === null ? Effect.void : sendQuietly({ _tag: "ChannelEmail", ...message, attempt: 1 }),
  );

const recoverSite = (siteId: string) =>
  Effect.gen(function* () {
    // The bucket key is the cast id, so each spelling of one id shares one bucket.
    // Phoenix hashes the raw path segment (a deliberate difference).
    const limited = yield* Effect.result(checkRecoveryLimit(castUuid(siteId) ?? siteId));
    if (limited._tag === "Failure") {
      const retryAfter = limited.failure.retryAfterSeconds;
      return problem(yield* currentPath, 429, "rate_limited", {
        headers: {
          "retry-after": String(retryAfter),
          ...quotaHeaders(monitoringLimits.recoveriesPerSitePerHour, 0, retryAfter),
        },
      });
    }
    // Always 202, so the endpoint does not tell which sites exist.
    const sent = yield* withRuntime(recoverySend(cast(siteId)));
    if (isUnavailable(sent)) {
      yield* Effect.logWarning("Monitoring recovery skipped: the runtime is not available");
    }
    return jsonResponse({ status: "recovery_requested" }, { status: 202 });
  }).pipe(Effect.orDie);

const showSite = (siteId: string) =>
  authorized(siteId, "current", ({ site }) =>
    Effect.map(siteBody(site), (body) => jsonResponse(body)),
  );

const changeSite = (siteId: string) =>
  authorized(siteId, "current", ({ site, actor }) =>
    orUnavailable(
      withRuntime(
        Effect.gen(function* () {
          const updated = yield* Effect.result(
            updateSite({ actor, siteId: site.id, params: yield* readParams }),
          );
          if (updated._tag === "Success") {
            // The alarm run arms the next slot. After a lost message, the sweep finds the late site.
            yield* sendQuietly({ _tag: "SiteAlarm", siteId: site.id });
            return jsonResponse(yield* siteBody(updated.success));
          }
          switch (updated.failure._tag) {
            case "@isagentready/monitoring/NotFound":
              return yield* failure(404, "not_found");
            case "@isagentready/monitoring/InvalidInput":
            case "@isagentready/monitoring/StateConflict":
              return yield* failure(422, "validation_error");
            default:
              return yield* Effect.die(updated.failure);
          }
        }),
      ),
    ),
  );

/** A delete of the runtime: `204`, or the `404` problem for `NotFound`. */
const deleted = <E extends { readonly _tag: string }, R>(
  removal: Effect.Effect<void, E, R>,
): Effect.Effect<
  Response,
  never,
  Exclude<R, MonitoringBaseServices> | HttpServerRequest.HttpServerRequest
> =>
  orUnavailable(
    withRuntime(
      Effect.matchEffect(removal, {
        onSuccess: () => Effect.succeed(HttpServerResponse.empty({ status: 204 })),
        onFailure: (error) =>
          error._tag === "@isagentready/monitoring/NotFound"
            ? failure(404, "not_found")
            : Effect.die(error),
      }),
    ),
  );

const removeSite = (siteId: string) =>
  authorized(siteId, "current", ({ site, actor }) =>
    deleted(deleteSite({ actor, siteId: site.id })),
  );

const siteStatus = (siteId: string) =>
  authorized(siteId, "current", ({ site }) =>
    Effect.gen(function* () {
      const latest = yield* (yield* Monitoring).latestRun(site.id);
      if (Option.isNone(latest)) {
        return yield* failure(404, "not_found");
      }
      const time = yield* Clock.currentTimeMillis;
      return jsonResponse(statusPayload(latest.value, site, time), {
        status: runStatusCode(latest.value),
      });
    }),
  );

const showPolicy = (siteId: string) =>
  authorized(siteId, "current", ({ site }) =>
    Effect.gen(function* () {
      const policy = yield* (yield* Monitoring).currentPolicy(site.id);
      return Option.isNone(policy)
        ? yield* failure(404, "not_found")
        : jsonResponse(serializePolicy(policy.value));
    }),
  );

/** The body with each UUID field in the form of `Ecto.UUID.cast/1`. */
const castFields = (
  params: Readonly<Record<string, unknown>>,
  fields: ReadonlyArray<string>,
): Readonly<Record<string, unknown>> =>
  Arr.reduce(fields, params, (acc, field) =>
    field in acc ? { ...acc, [field]: cast(acc[field]) } : acc,
  );

const newPolicy = (siteId: string) =>
  authorized(siteId, "current", ({ site, actor }) =>
    Effect.gen(function* () {
      const params = castFields(yield* readParams, ["request_id", "baseline_scan_id"]);
      if (typeof params["request_id"] !== "string") {
        return yield* failure(422, "validation_error");
      }
      const created = yield* withRuntime(
        Effect.result(createPolicy({ actor, siteId: site.id, body: params })),
      );
      if (isUnavailable(created)) {
        return yield* unavailable;
      }
      if (created._tag === "Success") {
        return jsonResponse(serializePolicy(created.success.policy), {
          status: created.success.replay ? 200 : 201,
        });
      }
      const error = created.failure;
      switch (error._tag) {
        case "@isagentready/monitoring/NotFound":
          return yield* failure(404, "not_found");
        case "@isagentready/monitoring/PolicyRejected":
          return Arr.some(error.problems, (item) => item.code === "invalid_params")
            ? yield* failure(422, "validation_error")
            : problem(yield* currentPath, 422, "validation_error", {
                extra: { details: policyDetails(error) },
              });
        case "@isagentready/monitoring/StateConflict":
          return yield* failure(422, "validation_error");
        default:
          return yield* Effect.die(error);
      }
    }),
  );

const history = (siteId: string) =>
  authorized(siteId, "current", ({ site }) =>
    Effect.gen(function* () {
      const params = yield* readParams;
      const runs = yield* Effect.result(
        listRuns({
          siteId: site.id,
          limit: parseLimit(params["limit"]),
          before: cast(params["before"]),
        }),
      );
      if (runs._tag === "Success") {
        return jsonResponse({ runs: Arr.map(runs.success, serializeRun) });
      }
      return runs.failure._tag === "@isagentready/monitoring/InvalidInput"
        ? problem(yield* currentPath, 400, "invalid_cursor", {
            detail: "The before cursor is not a monitoring run of this site",
          })
        : yield* Effect.die(runs.failure);
    }),
  );

const diff = (siteId: string, runId: string) =>
  authorized(siteId, "current", ({ site }) =>
    Effect.gen(function* () {
      const run = yield* getRun(site.id, cast(runId));
      if (Option.isNone(run)) {
        return yield* failure(404, "not_found");
      }
      const result = run.value.result;
      return jsonResponse(result === null || result === false ? {} : result);
    }),
  );

/** The answer of a channel that `createChannel` refused. */
const channelFailure = (
  error: Effect.Error<ReturnType<typeof createChannel>>,
  params: Parameters<typeof channelDetails>[1],
) =>
  Effect.gen(function* () {
    switch (error._tag) {
      case "@isagentready/monitoring/NotFound":
        return yield* failure(404, "not_found");
      case "@isagentready/monitoring/StateConflict":
        return error.reason === "channel_limit_exceeded"
          ? yield* failure(409, "channel_limit_exceeded")
          : yield* failure(422, "validation_error");
      case "@isagentready/monitoring/InvalidInput":
        return problem(yield* currentPath, 422, "validation_error", {
          extra: { details: channelDetails(error, params) },
        });
      case "@isagentready/monitoring/RateLimited":
        return problem(yield* currentPath, 429, "rate_limited", {
          headers: { "retry-after": String(error.retryAfterSeconds) },
        });
      case "@isagentready/monitoring/LimitUnavailable":
        return problem(yield* currentPath, 503, "unavailable", {
          detail: "The channel could not be created. Try again later.",
        });
      default:
        return yield* Effect.die(error);
    }
  });

const newChannel = (siteId: string) =>
  authorized(siteId, "current", ({ site, actor }) =>
    Effect.gen(function* () {
      const params = castFields(yield* readParams, ["request_id"]);
      const created = yield* withSecrets(
        withOutbound(
          "channel_check",
          Effect.result(createChannel({ actor, siteId: site.id, body: params })),
        ),
      );
      if (isUnavailable(created)) {
        return yield* unavailable;
      }
      if (created._tag === "Failure") {
        return yield* channelFailure(created.failure, params);
      }
      const { channel, webhookSecret, email } = created.success;
      if (email !== null) {
        // A lost message is sent again by the outbox sweep of the queue consumer.
        yield* withRuntime(sendQuietly({ _tag: "ChannelEmail", ...email, attempt: 1 }));
      }
      return jsonResponse(
        webhookSecret === null
          ? { channel: serializeChannel(channel) }
          : { channel: serializeChannel(channel), webhook_secret: webhookSecret },
        { status: 201 },
      );
    }),
  );

const rotateSecret = (siteId: string, channelId: string) =>
  authorized(siteId, "current", ({ site, actor }) =>
    Effect.gen(function* () {
      const rotated = yield* withSecrets(
        withOutbound(
          "channel_check",
          Effect.result(
            rotateWebhookSecret({ actor, siteId: site.id, channelId: cast(channelId) }),
          ),
        ),
      );
      if (isUnavailable(rotated)) {
        return yield* unavailable;
      }
      if (rotated._tag === "Success") {
        return jsonResponse({
          channel: serializeChannel(rotated.success.channel),
          webhook_secret: rotated.success.webhookSecret,
        });
      }
      return rotated.failure._tag === "@isagentready/monitoring/NotFound"
        ? yield* failure(404, "not_found")
        : yield* Effect.die(rotated.failure);
    }),
  );

const removeChannel = (siteId: string, channelId: string) =>
  authorized(siteId, "current", ({ site, actor }) =>
    deleted(deleteChannel({ actor, siteId: site.id, channelId: cast(channelId) })),
  );

export const monitoringHandlers: GroupLayer<"monitoring"> = HttpApiBuilder.group(
  IsAgentReadyApi,
  "monitoring",
  (group) =>
    group
      .handle("createMonitoringSite", () => Effect.orDie(createSite))
      .handle("recoverMonitoringSite", ({ params }) => recoverSite(params.site_id))
      .handle("verifyMonitoringSite", ({ params }) => verifySite(params.site_id))
      .handle("getMonitoringSite", ({ params }) => showSite(params.site_id))
      .handle("updateMonitoringSite", ({ params }) => changeSite(params.site_id))
      .handle("deleteMonitoringSite", ({ params }) => removeSite(params.site_id))
      .handle("getMonitoringPolicy", ({ params }) => showPolicy(params.site_id))
      .handle("createMonitoringPolicy", ({ params }) => newPolicy(params.site_id))
      .handle("getMonitoringHistory", ({ params }) => history(params.site_id))
      .handle("getMonitoringDiff", ({ params }) => diff(params.site_id, params.run_id))
      .handle("getMonitoringStatus", ({ params }) => siteStatus(params.site_id))
      .handle("createMonitoringChannel", ({ params }) => newChannel(params.site_id))
      .handle("rotateMonitoringChannelSecret", ({ params }) =>
        rotateSecret(params.site_id, params.channel_id),
      )
      .handle("deleteMonitoringChannel", ({ params }) =>
        removeChannel(params.site_id, params.channel_id),
      ),
);
