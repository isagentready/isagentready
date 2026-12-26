/**
 * The handlers of the page scan endpoints. The Worker serves them only when
 * page scans are on (`RouteSettings.pageScans`). No log line here holds the
 * URL or the path of a page: a path can hold a token.
 */
import { type Page, type PageScanDetail, PageScanning } from "@isagentready/db/PageScanning";
import type { PageScanRow, PageTargetRow } from "@isagentready/db/Rows";
import type { Locale } from "@isagentready/report/routes";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { loadPageReport } from "../../reports/builder.ts";
import { issueCancelToken } from "../../scans/cancel.ts";
import { failureLogFields } from "../../scans/failureLog.ts";
import type { InitiationSettings } from "../../scans/initiation.ts";
import {
  type InitiatedPageScan,
  initiatePageScan,
  type PageInitiationError,
} from "../../scans/pageInitiation.ts";
import { POLL_INTERVAL_SECONDS } from "../../scans/report.ts";
import { findPageTarget, pageOf } from "../../scans/pageTargets.ts";
import { PageScansApi } from "../Api.ts";
import { ParsedBody } from "../frame/body.ts";
import { clientIp } from "../frame/frame.ts";
import { queryParams } from "../frame/params.ts";
import { jsonResponse } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";
import { ApiRateLimit } from "./scanHandlers.ts";
import {
  pollHeaders,
  scanProblem,
  reportLocale,
  serviceUnavailable,
  tooManyRequests,
} from "./scanResponses.ts";

const targetBody = (target: PageTargetRow) => ({
  url: `${target.origin}${target.path}`,
  domain: target.domain,
  path: target.path,
});

/** The members that each answer about a page scan without a report has. */
const scanBody = ({ scan, target }: PageScanDetail) => ({
  id: scan.id,
  status: scan.status,
  methodology_version: scan.methodology_version,
  target: targetBody(target),
});

/** The report of a completed page scan. A result that is not readable now is `503`. */
const reportResponse = (scan: PageScanRow, locale: Locale) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    return Option.match(yield* loadPageReport(scan, locale), {
      onNone: () => serviceUnavailable(request, "The page scan result is not readable."),
      onSome: (report) => jsonResponse(report),
    });
  });

/** The answer to a request that the database or the scan service cannot serve now. */
const unavailable = (error: unknown) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    yield* Effect.logError("Page scan request failed").pipe(
      Effect.annotateLogs(failureLogFields(error)),
    );
    return serviceUnavailable(
      request,
      "The scan service is temporarily unavailable. Retry after the number of seconds in Retry-After.",
    );
  });

const limitDetails = {
  hourly: "Scan limit exceeded",
  domain: "Page scan limit of this domain exceeded",
  daily: "Daily page scan limit exceeded",
};

/** The response of a page scan that did not start. */
const initiationProblem = (
  request: HttpServerRequest.HttpServerRequest,
  error: PageInitiationError,
  client: "api" | "web",
) => {
  switch (error._tag) {
    case "@isagentready/api/ScanValidationFailed":
      return Effect.succeed(scanProblem(request, 422, "validation_error", error.message));
    case "@isagentready/api/PageScanRateLimited":
      return Effect.succeed(
        tooManyRequests(request, limitDetails[error.scope], error.retryAfterSeconds, {
          limit: error.limit,
          policy: error.scope === "daily" ? "daily" : "hourly",
          extra:
            client === "web" && error.scope === "daily"
              ? { reason: error.reason, scope: error.scope }
              : { reason: error.reason },
        }),
      );
    default:
      return unavailable(error);
  }
};

type StartServices =
  | HttpServerRequest.HttpServerRequest
  | ParsedBody
  | ApiRateLimit
  | Effect.Services<ReturnType<typeof initiatePageScan>>;

/**
 * Starts the page scan of the request, or gives the refusal. The API and the
 * web app use the same checks and limits.
 *
 * `url` comes only from the body. A query of a request can reach the log of a
 * proxy, and the path of the URL can hold a token.
 */
const submitPageScan = <E, R>(
  settings: InitiationSettings,
  client: "api" | "web",
  respond: (
    initiated: InitiatedPageScan,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { params } = yield* ParsedBody;
    const url = params["url"];
    if (url === undefined) {
      return scanProblem(request, 400, "bad_request", "Missing required parameter: url");
    }
    const ip = clientIp(request);
    const limiter = yield* ApiRateLimit;
    if (!(yield* limiter.allow(`scan:${ip}`))) {
      return tooManyRequests(request, "Too many requests", 60);
    }
    const initiated = yield* initiatePageScan(
      Predicate.isString(url) ? url : "",
      { kind: "ip", ip },
      settings,
    ).pipe(Effect.result);
    if (initiated._tag === "Failure") {
      return yield* initiationProblem(request, initiated.failure, client);
    }
    return yield* respond(initiated.success);
  });

const createPageScan = (settings: InitiationSettings) =>
  submitPageScan(settings, "api", (initiated) =>
    Effect.gen(function* () {
      const { scan, state } = initiated;
      if (state === "cooldown") {
        return yield* reportResponse(scan, "en");
      }
      const token = state === "created" ? yield* issueCancelToken(scan.id) : Option.none();
      return jsonResponse(
        {
          ...scanBody(initiated),
          poll_url: `/api/v2/page-scans/${scan.id}`,
          retry_after: POLL_INTERVAL_SECONDS,
          message: "Page scan started.",
          ...(Option.isSome(token) ? { cancel_token: token.value } : {}),
        },
        { status: 202, headers: pollHeaders },
      );
    }),
  );

/** The start of the page scan form of the web app. The answer says only where the result is. */
export const startWebPageScan = (
  settings: InitiationSettings,
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, StartServices> =>
  submitPageScan(settings, "web", ({ scan, state, target }) =>
    Effect.succeed(
      jsonResponse(
        { id: scan.id, domain: target.domain, state },
        { status: state === "cooldown" ? 200 : 202 },
      ),
    ),
  );

const endedMessage = (scan: PageScanRow): string =>
  scan.status === "canceled"
    ? "The page scan was canceled."
    : (scan.error_message ?? "Scan failed.");

const SCAN_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

const getPageScan = (id: string) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const pageScanning = yield* PageScanning;
    const found = SCAN_ID.test(id)
      ? yield* pageScanning.getScanDetail(Str.toLowerCase(id))
      : Option.none();
    if (Option.isNone(found)) {
      return scanProblem(request, 404, "not_found", "No page scan has this ID.");
    }
    const { scan } = found.value;
    switch (scan.status) {
      case "completed":
        return yield* reportResponse(scan, yield* reportLocale);
      case "pending":
      case "running":
        return jsonResponse(
          {
            ...scanBody(found.value),
            retry_after: POLL_INTERVAL_SECONDS,
            message: `Page scan is ${scan.status}. Poll this endpoint for the report after the number of seconds in Retry-After.`,
          },
          { status: 202, headers: pollHeaders },
        );
      case "failed":
      case "canceled":
        return jsonResponse({ ...scanBody(found.value), message: endedMessage(scan) });
      default: {
        const exhaustive: never = scan.status;
        return exhaustive;
      }
    }
  });

const submittedUrl = Effect.map(
  Effect.service(HttpServerRequest.HttpServerRequest),
  (request): string =>
    queryParams(
      Option.getOrElse(HttpServerRequest.toURL(request), () => new URL("http://localhost/")),
    ).text("url") ?? "",
);

/** The newest completed page scan of a page. */
const latestCompleted = (page: Page) =>
  Effect.gen(function* () {
    const target = yield* findPageTarget(page);
    return Option.isNone(target)
      ? Option.none()
      : Arr.head(yield* (yield* PageScanning).history(target.value.id, 1));
  });

const getLatestPageReport = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const page = pageOf(yield* submittedUrl);
  if (Result.isFailure(page)) {
    return scanProblem(request, 422, "validation_error", page.failure);
  }
  const latest = yield* latestCompleted(page.success);
  return Option.isNone(latest)
    ? scanProblem(
        request,
        404,
        "not_found",
        "No completed page scan found for this URL. POST /api/v2/page-scans to start one.",
      )
    : yield* reportResponse(latest.value, yield* reportLocale);
});

/** The handlers of the page scan group. */
export const pageScanHandlers = (
  settings: InitiationSettings,
): GroupLayer<"pageScans", "PageScansApi"> =>
  HttpApiBuilder.group(PageScansApi, "pageScans", (group) =>
    group
      .handle("createPageScan", () => Effect.catch(createPageScan(settings), unavailable))
      .handle("getLatestPageReport", () => Effect.catch(getLatestPageReport, unavailable))
      .handle("getPageScan", ({ params }) => Effect.catch(getPageScan(params.id), unavailable)),
  );
