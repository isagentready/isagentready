/**
 * The internal endpoints of the monitoring pages. Only the web Worker calls
 * them, through its service binding, with the shared secret of the
 * internal endpoints. They are not part of the public contract.
 *
 * | Endpoint | Body | Answer | Limit per client address and hour |
 * | --- | --- | --- | --- |
 * | `POST /internal/web/monitoring/view` | `{ siteId, newSite }` | `ViewAnswer` | none |
 * | `POST /internal/web/monitoring/action` | `ActionRequest` | `ActionAnswer` | 300 (`monitoring-action`), 60 for `check_proof` (`monitoring-proof`) |
 * | `POST /internal/web/monitoring/link` | `{ kind, token, locale }` | `LinkAnswer` | 60 (`monitoring-link`) |
 * | `POST /internal/web/monitoring/legacy` | `{ siteId, managementToken, email, locale }` | `LegacyAnswer` | 20 (`monitoring-legacy`) |
 * | `POST /internal/web/monitoring/outcome-import?siteId=&kind=&locale=[&check=1]` | the raw import, or nothing for the access check | `ActionAnswer` | 300 (`monitoring-action`); 30 per address and 10 per site for the import itself |
 *
 * The session token of the browser comes in the header
 * `x-monitoring-session-token`, never in a URL. A limit gives `429` with
 * `retry-after`. A failure of the database gives `503`; the answer holds no
 * value of the request.
 */
import {
  ActionRequest,
  OutcomeImportKind,
  type ViewAnswer,
} from "@isagentready/monitoring-page/model";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { ParsedBody } from "../http/frame/body.ts";
import { clientIp } from "../http/frame/frame.ts";
import { jsonResponse } from "../http/frame/problem.ts";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import { type ActionServices, runAction } from "./actions.ts";
import {
  consumeAccessLink,
  confirmEmailChannel,
  migrateLegacyAccess,
  useRecoveryLink,
} from "./links.ts";
import { importOutcomes, type OutcomeImportServices } from "./outcomeImports.ts";
import { buildView, type ViewServices } from "./view.ts";

/**
 * The header of the session token of the browser. The platform redacts the value of a header with
 * `token` in its name in the invocation logs.
 */
const SESSION_HEADER = "x-monitoring-session-token";

/** The earlier name. A web Worker of the previous release still sends it during a deploy. */
const EARLIER_SESSION_HEADER = "x-monitoring-session";

/** The hourly limits of the endpoints, per client address. */
const monitoringWebLimits = { action: 300, proof: 60, link: 60, legacy: 20 } as const;

const NO_STORE = { "cache-control": "private, no-store" } as const;

const json = (status: number, body: unknown): HttpServerResponse.HttpServerResponse =>
  jsonResponse(body, { status, headers: NO_STORE });

const unavailable = json(503, { error: "unavailable" });
const badRequest = json(400, { error: "bad_request" });

const Token = Schema.String.check(Schema.isMaxLength(512));
const Locale = Schema.Literals(["en", "nl"]);
const SiteId = Schema.String.check(Schema.isMaxLength(64));

const ViewBody = Schema.Struct({ siteId: Schema.NullOr(SiteId), newSite: Schema.Boolean });
const LinkBody = Schema.Struct({
  kind: Schema.Literals(["access", "email", "recovery"]),
  token: Token,
  locale: Locale,
});
const LegacyBody = Schema.Struct({
  siteId: SiteId,
  managementToken: Token,
  email: Schema.String.check(Schema.isMaxLength(1024)),
  locale: Locale,
});

/** The body parameters as the schema, or `None`. */
const bodyAs = <A, I>(schema: Schema.Codec<A, I>) =>
  Effect.map(Effect.service(ParsedBody), (body) => Schema.decodeUnknownOption(schema)(body.params));

/** The session token of a request, or an empty string. */
export const sessionTokenOf = (headers: Readonly<Record<string, string | undefined>>): string => {
  const value = headers[SESSION_HEADER] ?? headers[EARLIER_SESSION_HEADER] ?? "";
  return value.length <= 512 ? value : "";
};

const sessionToken = Effect.map(HttpServerRequest.HttpServerRequest, (request) =>
  sessionTokenOf(request.headers),
);

/** Spends one unit of an hourly bucket of the client address. `Some` is the `429` answer. */
const limited = (bucket: string, limit: number) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const hit = yield* (yield* RequestQuota).hit(`${bucket}:${clientIp(request)}`, limit);
    return hit._tag === "Denied"
      ? Option.some(
          jsonResponse(
            { error: "rate_limited", retry_after: hit.retryAfterSeconds },
            {
              status: 429,
              headers: { ...NO_STORE, "retry-after": String(hit.retryAfterSeconds) },
            },
          ),
        )
      : Option.none();
  });

const view = Effect.gen(function* () {
  const body = yield* bodyAs(ViewBody);
  if (Option.isNone(body)) {
    return badRequest;
  }
  const answer: ViewAnswer = yield* buildView({
    sessionToken: yield* sessionToken,
    siteId: body.value.siteId,
    newSite: body.value.newSite,
  });
  return json(200, answer);
}).pipe(
  Effect.catchTags({
    "@isagentready/db/DatabaseError": () => Effect.succeed(unavailable),
    "@isagentready/db/LimitExceeded": () => Effect.succeed(unavailable),
    "@isagentready/db/ScanDocumentError": () => Effect.succeed(unavailable),
  }),
);

const handleLimited = <A, I, E, R>(
  schema: Schema.Codec<A, I>,
  bucketOf: (value: A) => readonly [string, number],
  run: (value: A, request: HttpServerRequest.HttpServerRequest) => Effect.Effect<unknown, E, R>,
) =>
  Effect.gen(function* () {
    const body = yield* bodyAs(schema);
    if (Option.isNone(body)) {
      return badRequest;
    }
    const [bucket, limit] = bucketOf(body.value);
    const denied = yield* limited(bucket, limit);
    if (Option.isSome(denied)) {
      return denied.value;
    }
    const request = yield* HttpServerRequest.HttpServerRequest;
    return json(200, yield* run(body.value, request));
  });

const action = handleLimited(
  ActionRequest,
  (body) =>
    body.action === "check_proof"
      ? ["monitoring-proof", monitoringWebLimits.proof]
      : ["monitoring-action", monitoringWebLimits.action],
  (body, request) =>
    Effect.flatMap(sessionToken, (token) =>
      runAction({ ...body, sessionToken: token, ip: clientIp(request) }),
    ),
).pipe(
  Effect.catchTags({
    "@isagentready/db/DatabaseError": () => Effect.succeed(unavailable),
    "@isagentready/db/LimitExceeded": () => Effect.succeed(unavailable),
    "@isagentready/db/BatchConflict": () => Effect.succeed(unavailable),
  }),
);

const link = handleLimited(
  LinkBody,
  () => ["monitoring-link", monitoringWebLimits.link],
  ({ kind, token, locale }) =>
    kind === "access"
      ? consumeAccessLink({ token, locale })
      : kind === "email"
        ? confirmEmailChannel(token)
        : useRecoveryLink(token),
).pipe(
  Effect.catchTags({
    "@isagentready/db/DatabaseError": () => Effect.succeed(unavailable),
    "@isagentready/db/LimitExceeded": () => Effect.succeed(unavailable),
  }),
);

const legacy = handleLimited(
  LegacyBody,
  () => ["monitoring-legacy", monitoringWebLimits.legacy],
  (body, request) => migrateLegacyAccess({ ...body, ip: clientIp(request) }),
).pipe(
  Effect.catchTags({
    "@isagentready/db/DatabaseError": () => Effect.succeed(unavailable),
    "@isagentready/db/LimitExceeded": () => Effect.succeed(unavailable),
  }),
);

const OutcomeImportQuery = Schema.Struct({
  siteId: SiteId,
  kind: OutcomeImportKind,
  locale: Locale,
  /** `1`: only the access check, without a body. */
  check: Schema.optionalKey(Schema.Literal("1")),
});

/** One outcome import: the route in the query, the raw import in the body. */
const outcomeImport = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const query = Option.flatMap(HttpServerRequest.toURL(request), (url) =>
    Schema.decodeUnknownOption(OutcomeImportQuery)(Record.fromEntries(url.searchParams.entries())),
  );
  if (Option.isNone(query)) {
    return badRequest;
  }
  const denied = yield* limited("monitoring-action", monitoringWebLimits.action);
  if (Option.isSome(denied)) {
    return denied.value;
  }
  const { check, ...route } = query.value;
  const answer = yield* importOutcomes({
    ...route,
    checkOnly: check === "1",
    sessionToken: yield* sessionToken,
    ip: clientIp(request),
    request,
  });
  return json(200, answer);
}).pipe(
  Effect.catchTags({
    "@isagentready/db/DatabaseError": () => Effect.succeed(unavailable),
    "@isagentready/db/LimitExceeded": () => Effect.succeed(unavailable),
  }),
);

/** The services of the endpoints. */
export type MonitoringWebServices =
  | ViewServices
  | ActionServices
  | OutcomeImportServices
  | RequestQuota;

/** The routes. The Worker gives the services; each handler gets them. */
export const monitoringWebRoutes = <R>(
  services: Layer.Layer<MonitoringWebServices, never, R>,
): Layer.Layer<
  never,
  never,
  | HttpRouter.HttpRouter
  | HttpRouter.Request<"Requires", ParsedBody>
  | HttpRouter.Request.From<"Requires", Exclude<R, HttpRouter.Provided>>
> => {
  const route = (
    path: `/${string}`,
    handler: Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      never,
      MonitoringWebServices | ParsedBody | HttpServerRequest.HttpServerRequest
    >,
  ) =>
    HttpRouter.add(
      "POST",
      `/internal/web/monitoring${path}`,
      handler.pipe(Effect.provide(services)),
    );
  return Layer.mergeAll(
    route("/view", view),
    route("/action", action),
    route("/link", link),
    route("/legacy", legacy),
    route("/outcome-import", outcomeImport),
  );
};
