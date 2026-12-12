/**
 * The handlers of the scan group. Port of `Api.V1.ScanController.show/2` and
 * `create/2`, plus the cancel endpoint. The Worker gives each request its
 * services through `run`, because the D1, R2 and Durable Object bindings
 * exist only inside a request.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { cancelScan, issueCancelToken } from "../../scans/cancel.ts";
import {
  initiateScans,
  type InitiatedScan,
  type InitiationError,
  type InitiationSettings,
} from "../../scans/initiation.ts";
import { buildV1, type V1Options } from "@isagentready/report/v1";
import {
  checkpointCatalog,
  loadReadableScan,
  loadStoredScan,
  reportBuilder,
} from "../../reports/builder.ts";
import { catalogTexts } from "../../reports/texts.ts";
import { isContractV4Scan } from "@isagentready/report/generation";
import { buildV4 } from "@isagentready/report/v4";
import { methodologyLabel, pendingBody, POLL_INTERVAL_SECONDS } from "../../scans/report.ts";
import type { ScanAccepted } from "../../scans/reportShapes.ts";
import { publicWebsiteDomain } from "../../scans/websiteDomain.ts";
import { IsAgentReadyApi } from "../Api.ts";
import { readParams } from "../frame/body.ts";
import { queryParams } from "../frame/params.ts";
import { clientIp } from "../frame/frame.ts";
import { jsonResponse, problem as problemResponse, requestPath } from "../frame/problem.ts";
import { quotaHeaders } from "../frame/rateLimit.ts";
import type { GroupLayer } from "../services.ts";

/** A short burst limit per client address. The Rate Limiting binding implements it. */
export class ApiRateLimit extends Context.Service<
  ApiRateLimit,
  { readonly allow: (key: string) => Effect.Effect<boolean> }
>()("@isagentready/api/ApiRateLimit") {}

const problem = (
  request: HttpServerRequest.HttpServerRequest,
  status: number,
  code: string,
  detail: string,
  extra: Readonly<Record<string, number>> = {},
  headers: Readonly<Record<string, string>> = {},
): HttpServerResponse.HttpServerResponse =>
  problemResponse(requestPath(request.url), status, code, { detail, extra, headers });

const pollHeaders = { "retry-after": String(POLL_INTERVAL_SECONDS) };
const UNAVAILABLE_RETRY_AFTER_SECONDS = POLL_INTERVAL_SECONDS;

const UrlPayload = Schema.Struct({ url: Schema.String });

/**
 * `serialize_scan_report/3` of a completed scan: the legacy shape with the
 * canonical v3 report. A scan without a readable document is `None`.
 */
const completedReport = (scanId: string, domain: string, options: V1Options) =>
  Effect.gen(function* () {
    const loaded = yield* loadReadableScan(scanId);
    if (Option.isNone(loaded)) {
      return Option.none();
    }
    const builder = yield* reportBuilder;
    const report = buildV1(builder, loaded.value.scan, domain, loaded.value.timing, options);
    return Option.some(yield* Effect.orDie(Effect.fromResult(report)));
  });

const acceptedBody = (initiated: InitiatedScan, cancelToken: string | undefined): ScanAccepted => ({
  id: initiated.scan.id,
  domain: initiated.website.domain,
  status: initiated.scan.status,
  methodology_version: methodologyLabel(initiated.scan),
  profiles: null,
  poll_url: `/api/v1/scan/${initiated.website.domain}`,
  retry_after: POLL_INTERVAL_SECONDS,
  message:
    "Scan enqueued. Poll the poll_url for results after the number of seconds in Retry-After.",
  ...(cancelToken === undefined ? {} : { cancel_token: cancelToken }),
});

const tooManyRequests = (
  request: HttpServerRequest.HttpServerRequest,
  detail: string,
  seconds: number,
  limit?: number,
) =>
  problem(
    request,
    429,
    "rate_limited",
    detail,
    { retry_after: seconds },
    // `RateLimiter.put_rate_limit_headers/3` with the bucket of the limit.
    {
      "retry-after": String(seconds),
      ...(limit === undefined ? {} : quotaHeaders(limit, 0, seconds)),
    },
  );

const serviceUnavailable = (
  request: HttpServerRequest.HttpServerRequest,
  detail: string,
): HttpServerResponse.HttpServerResponse =>
  problem(
    request,
    503,
    "unavailable",
    detail,
    { retry_after: UNAVAILABLE_RETRY_AFTER_SECONDS },
    { "retry-after": String(UNAVAILABLE_RETRY_AFTER_SECONDS) },
  );

/** The response of a failed initiation. */
const initiationProblem = (
  request: HttpServerRequest.HttpServerRequest,
  error: InitiationError,
  settings: InitiationSettings,
) => {
  switch (error._tag) {
    case "@isagentready/api/ScanValidationFailed":
      return Effect.succeed(problem(request, 422, "validation_error", error.message));
    case "@isagentready/api/ScanRateLimited":
      return Effect.succeed(
        tooManyRequests(
          request,
          "Scan limit exceeded",
          error.retryAfterSeconds,
          settings.limits.scansPerIpPerHour,
        ),
      );
    case "@isagentready/api/ScanServiceUnavailable":
      return Effect.as(
        Effect.logWarning("Scan start dependency unavailable").pipe(
          Effect.annotateLogs({ reason: error.reason }),
        ),
        serviceUnavailable(
          request,
          "The scan service is temporarily unavailable. Retry after the number of seconds in Retry-After.",
        ),
      );
    default:
      return Effect.as(
        Effect.logError("Scan creation failed").pipe(Effect.annotateLogs({ error: error._tag })),
        problem(request, 422, "validation_error", "The scan could not be started."),
      );
  }
};

/**
 * The audience of a scan start. The web app also gets the initiation state,
 * because the cancel token is missing also for a created scan when its
 * registration fails (#409). The public answer stays as the contract says.
 */
type StartAudience = "public" | "web";

/** The response of a started or reused scan. */
const initiatedResponse = (
  request: HttpServerRequest.HttpServerRequest,
  first: InitiatedScan,
  audience: StartAudience,
) =>
  Effect.gen(function* () {
    if (first.state === "cooldown") {
      const report = yield* completedReport(first.scan.id, first.website.domain, {});
      return Option.match(report, {
        onNone: () => serviceUnavailable(request, "The scan result is not readable."),
        onSome: (body) => jsonResponse(body),
      });
    }
    const token =
      first.state === "created"
        ? Option.getOrUndefined(yield* issueCancelToken(first.scan.id))
        : undefined;
    const body = acceptedBody(first, token);
    return jsonResponse(audience === "web" ? { ...body, initiation: first.state } : body, {
      status: 202,
      headers: pollHeaders,
    });
  });

const createScan = (
  payload: { readonly url?: unknown },
  settings: InitiationSettings,
  audience: StartAudience,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (payload.url === undefined) {
      return problem(request, 400, "bad_request", "Missing required parameter: url");
    }
    const ip = clientIp(request);
    const limiter = yield* ApiRateLimit;
    if (!(yield* limiter.allow(`scan:${ip}`))) {
      return tooManyRequests(request, "Too many requests", 60);
    }
    const url = Schema.is(UrlPayload)(payload) ? payload.url : "";
    const initiated = yield* initiateScans([url], { kind: "ip", ip }, settings).pipe(Effect.result);
    if (initiated._tag === "Failure") {
      return yield* initiationProblem(request, initiated.failure, settings);
    }
    const [first] = initiated.success.scans;
    return first === undefined
      ? problem(request, 422, "validation_error", "The scan could not be started.")
      : yield* initiatedResponse(request, first, audience);
  });

/** The latest scan of a public domain, or none for a domain without a host. */
const latestScanOf = (domain: string) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const normalized = yield* publicWebsiteDomain(domain);
    return normalized === undefined
      ? Option.none()
      : yield* scanning.latestScanByDomain(normalized);
  });

export const getScan = (
  domain: string,
  query: V1Options,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  QueryError | ScanDocumentError,
  Scanning | ScanDocumentStore | Benchmarks | HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const latest = yield* latestScanOf(domain);
    if (Option.isSome(latest)) {
      const scan = latest.value;
      if (scan.status === "completed") {
        const report = yield* completedReport(scan.id, domain, query);
        if (Option.isSome(report)) {
          return jsonResponse(report.value);
        }
      }
      if (scan.status === "pending" || scan.status === "running") {
        return jsonResponse(pendingBody(scan, domain), {
          status: 202,
          headers: pollHeaders,
        });
      }
    }
    return problem(
      request,
      404,
      "not_found",
      `No scan found for ${domain}. POST /api/v1/scan to start one.`,
    );
  });

/**
 * `GET /api/v2/scans/{domain}/report`: report contract 4.0 of the latest
 * completed scan. A scan under an older methodology keeps contract 3.2, so
 * this endpoint answers 409 and names the v1 endpoint.
 */
const getScanReportV4 = (
  domain: string,
  locale: "en" | "nl",
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  QueryError | ScanDocumentError,
  Scanning | ScanDocumentStore | Benchmarks | HttpServerRequest.HttpServerRequest
> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const latest = yield* latestScanOf(domain);
    const completed = Option.filter(latest, (scan) => scan.status === "completed");
    const loaded = Option.isSome(completed)
      ? yield* loadStoredScan(completed.value.id)
      : Option.none();
    if (Option.isNone(loaded)) {
      return problem(request, 404, "not_found", `No completed scan found for ${domain}.`);
    }
    const scan = loaded.value.scan;
    if (!isContractV4Scan(scan)) {
      return problem(
        request,
        409,
        "report_contract_v3",
        `The latest scan of ${domain} has report contract 3.2. GET /api/v1/scan/${domain} serves it.`,
      );
    }
    const builder = yield* reportBuilder;
    const catalog = yield* checkpointCatalog;
    const report = buildV4(builder, { texts: catalogTexts, catalog }, scan, domain, { locale });
    return jsonResponse(yield* Effect.orDie(Effect.fromResult(report)));
  });

const bearerToken = (request: HttpServerRequest.HttpServerRequest): string => {
  const header = request.headers["authorization"] ?? "";
  return Str.startsWith(header, "Bearer ") ? Str.trim(Str.slice("Bearer ".length)(header)) : "";
};

const cancel = (scanId: string) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const limiter = yield* ApiRateLimit;
    if (!(yield* limiter.allow(`cancel:${clientIp(request)}`))) {
      return problem(
        request,
        429,
        "rate_limited",
        "Too many requests",
        { retry_after: 60 },
        {
          "retry-after": "60",
        },
      );
    }
    const result = yield* Effect.result(cancelScan(scanId, bearerToken(request)));
    if (result._tag === "Success") {
      return jsonResponse({ id: scanId, status: "canceled" });
    }
    switch (result.failure._tag) {
      case "@isagentready/api/CancelNotAuthorized":
        return problem(request, 401, "unauthorized", "A valid cancel token is required.");
      case "@isagentready/api/ScanNotCancelable":
        return problem(request, 409, "not_cancelable", "The scan is not pending or running.");
      default:
        yield* Effect.logError("Scan cancel failed").pipe(
          Effect.annotateLogs({ error: result.failure }),
        );
        return problem(request, 503, "unavailable", "The scan could not be canceled.");
    }
  });

/** `POST /api/v1/scan` takes `url` from the query or the body, as `conn.params` does. */
const readScanPayload = Effect.map(readParams, (values) => ({ url: values["url"] }));

/**
 * The query of `GET /api/v1/scan/{domain}`: `report_opts/1`. An unknown
 * value means the default, and the last value of a repeated key wins.
 */
const scanQuery = Effect.map(
  Effect.service(HttpServerRequest.HttpServerRequest),
  (request): V1Options => {
    const params = queryParams(
      Option.getOrElse(HttpServerRequest.toURL(request), () => new URL("http://localhost/")),
    );
    return {
      checkpoints: params.text("checkpoints") === "failing" ? "failing" : "all",
      includeContract: params.text("include") === "contract",
    };
  },
);

/** The `locale` query of the 4.0 report: `nl`, else `en`. */
const reportLocale = Effect.map(
  Effect.service(HttpServerRequest.HttpServerRequest),
  (request): "en" | "nl" =>
    queryParams(
      Option.getOrElse(HttpServerRequest.toURL(request), () => new URL("http://localhost/")),
    ).text("locale") === "nl"
      ? "nl"
      : "en",
);

/** The handlers of the scan group. */
export const scanHandlers = (settings: InitiationSettings): GroupLayer<"scans"> =>
  HttpApiBuilder.group(IsAgentReadyApi, "scans", (group) =>
    group
      .handle("createScan", () =>
        Effect.flatMap(readScanPayload, (payload) => createScan(payload, settings, "public")).pipe(
          Effect.orDie,
        ),
      )
      .handle("startWebScan", () =>
        Effect.flatMap(readScanPayload, (payload) => createScan(payload, settings, "web")).pipe(
          Effect.orDie,
        ),
      )
      .handle("getScanResults", ({ params }) =>
        Effect.flatMap(scanQuery, (query) => getScan(params.domain, query)).pipe(Effect.orDie),
      )
      .handle("cancelScan", ({ params }) => cancel(params.id))
      .handle("getScanReportV4", ({ params }) =>
        Effect.flatMap(reportLocale, (locale) => getScanReportV4(params.domain, locale)).pipe(
          Effect.orDie,
        ),
      ),
  );
