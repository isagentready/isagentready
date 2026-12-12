/**
 * The A2A 1.0 HTTP+JSON interface for scan tasks. Port of
 * `IsagentreadyWeb.A2aController` and `IsagentreadyWeb.A2aError`.
 *
 * A task is a scan: its id is the scan id. `scan_website` starts a scan
 * with the burst limit and the hourly scan quota of `POST /api/v1/scan`.
 * Streaming, task listing, cancellation, push notifications and an
 * extended agent card are not supported, as in Phoenix.
 */
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanRow } from "@isagentready/db/Rows";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { getCheckpoint } from "@isagentready/report/checkpoint-query";
import { isContractV4Scan } from "@isagentready/report/generation";
import type { Locale } from "@isagentready/report/routes";
import { buildV4 } from "@isagentready/report/v4";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as SecureRandomService from "effect/crypto/SecureRandom";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { type ParsedBody, readParams } from "../http/frame/body.ts";
import { clientIp } from "../http/frame/frame.ts";
import { notAcceptable, requestAcceptsJson } from "../http/frame/negotiation.ts";
import { queryParams } from "../http/frame/params.ts";
import { quotaHeaders } from "../http/frame/rateLimit.ts";
import { ApiRateLimit } from "../http/handlers/scanHandlers.ts";
import { isUuid } from "../mcp/inputValidator.ts";
import {
  checkpointCatalog,
  loadReadableScan,
  pageBuilder,
  reportBuilder,
} from "../reports/builder.ts";
import { type InitiationSettings, initiateScans, type ScanWorkflows } from "../scans/initiation.ts";
import { POLL_INTERVAL_SECONDS } from "../scans/report.ts";
import type { ProgressSink } from "../scans/pipeline.ts";
import type { ScanQuota } from "../scans/quota.ts";
import { publicDomain } from "../scans/target.ts";
import { publicWebsiteDomain } from "../scans/websiteDomain.ts";

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

const A2A_CONTENT_TYPE = "application/a2a+json; charset=utf-8";

/** `A2aError.status_name/2`. */
const statusName = (status: number, reason: string): string => {
  if (status === 404) {
    return "NOT_FOUND";
  }
  if (status === 409) {
    return "FAILED_PRECONDITION";
  }
  if (status === 429) {
    return "RESOURCE_EXHAUSTED";
  }
  if (status === 503) {
    return "UNAVAILABLE";
  }
  return [
    "TASK_NOT_CANCELABLE",
    "PUSH_NOTIFICATION_NOT_SUPPORTED",
    "UNSUPPORTED_OPERATION",
  ].includes(reason)
    ? "FAILED_PRECONDITION"
    : "INVALID_ARGUMENT";
};

const send = (
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(body, { status, contentType: A2A_CONTENT_TYPE, headers });

/** `send_error/5` with `A2aError.body/4`. */
const sendError = (
  status: number,
  reason: string,
  message: string,
  metadata?: Fields,
  headers: Readonly<Record<string, string>> = {},
): HttpServerResponse.HttpServerResponse =>
  send(
    status,
    {
      error: {
        code: status,
        status: statusName(status, reason),
        message,
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason,
            domain: "a2a-protocol.org",
            ...(metadata === undefined ? {} : { metadata }),
          },
        ],
      },
    },
    headers,
  );

const invalidTaskId = () => sendError(400, "INVALID_ARGUMENT", "The task ID must be a valid UUID");

/** `task_state/1`. */
const taskState = (status: ScanRow["status"]): string => {
  switch (status) {
    case "pending":
      return "TASK_STATE_SUBMITTED";
    case "running":
      return "TASK_STATE_WORKING";
    case "completed":
      return "TASK_STATE_COMPLETED";
    case "failed":
      return "TASK_STATE_FAILED";
    case "canceled":
      return "TASK_STATE_CANCELED";
    default:
      return "TASK_STATE_UNSPECIFIED";
  }
};

/** `DateTime.truncate(:second) |> DateTime.to_iso8601()`. */
const isoSeconds = (millis: number): string =>
  Str.replace(
    /\.\d+Z$/u,
    "Z",
  )(DateTime.formatIso(DateTime.makeUnsafe(Math.floor(millis / 1000) * 1000)));

type ReportServices = Scanning | ScanDocumentStore | Benchmarks;

type ContractVersion = "3.2" | "4.0";

interface ReportOptions {
  readonly contractVersion: ContractVersion;
  readonly locale: Locale;
}

const parseReportOptions = (
  rawVersion: unknown,
  rawLocale: unknown,
): Result.Result<ReportOptions, string> => {
  const contractVersion =
    rawVersion === undefined
      ? ("3.2" as const)
      : rawVersion === "3.2" || rawVersion === "4.0"
        ? rawVersion
        : undefined;
  if (contractVersion === undefined) {
    return Result.fail("contract_version must be 3.2 or 4.0");
  }
  const locale =
    rawLocale === undefined
      ? ("en" as const)
      : rawLocale === "en" || rawLocale === "nl"
        ? rawLocale
        : undefined;
  if (locale === undefined) {
    return Result.fail("locale must be en or nl");
  }
  return Result.succeed({ contractVersion, locale });
};

type ScanResultOutcome =
  | { readonly _tag: "Ready"; readonly data: Fields }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "ContractV3"; readonly domain: string };

type ScanTaskOutcome =
  | { readonly _tag: "Ready"; readonly task: Fields }
  | { readonly _tag: "Missing" }
  | { readonly _tag: "ContractV3"; readonly domain: string };

const contractV3Error = (domain: string): HttpServerResponse.HttpServerResponse => {
  const canonical = publicDomain(domain) ?? domain;
  return sendError(
    409,
    "REPORT_CONTRACT_V3",
    `The scan of ${canonical} uses report contract 3.2. Request contract_version "3.2" or omit contract_version.`,
  );
};

/**
 * `scan_result/2`: the v3 report with legacy A2A fields by default, or the
 * strict contract 4.0 report on opt-in.
 */
const scanResult = (
  scan: ScanRow,
  domain: string,
  options: ReportOptions,
): Effect.Effect<ScanResultOutcome, QueryError, ReportServices> =>
  Effect.gen(function* () {
    const loaded = yield* loadReadableScan(scan.id);
    if (Option.isNone(loaded)) {
      yield* Effect.logError("Completed scan without a document").pipe(
        Effect.annotateLogs({ scan: scan.id }),
      );
      return { _tag: "Missing" } as const;
    }
    const stored = loaded.value.scan;
    if (options.contractVersion === "4.0") {
      if (!isContractV4Scan(stored)) {
        return { _tag: "ContractV3", domain } as const;
      }
      const { builder, catalog, texts } = yield* pageBuilder(true);
      const report = yield* Effect.orDie(
        Effect.fromResult(
          buildV4(builder, { texts, catalog }, stored, domain, { locale: options.locale }),
        ),
      );
      return { _tag: "Ready", data: report } as const;
    }
    const builder = yield* reportBuilder;
    const report = yield* Effect.orDie(
      Effect.fromResult(
        builder.buildV3(stored, domain, {
          locale: options.locale,
        }),
      ),
    );
    return {
      _tag: "Ready",
      data: {
        ...report,
        domain,
        status: scan.status,
        overallScore: scan.overall_score,
        letterGrade: scan.letter_grade,
      },
    } as const;
  });

/** `scan_task/1`. A completed scan carries its result as an artifact. */
const scanTask = (
  scan: ScanRow,
  domain: string,
  options: ReportOptions,
): Effect.Effect<ScanTaskOutcome, QueryError, ReportServices> =>
  Effect.gen(function* () {
    const task = {
      id: scan.id,
      contextId: scan.id,
      status: { state: taskState(scan.status), timestamp: isoSeconds(scan.updated_at) },
    };
    if (scan.status !== "completed") {
      return { _tag: "Ready", task } as const;
    }
    const outcome = yield* scanResult(scan, domain, options);
    switch (outcome._tag) {
      case "Ready":
        return {
          _tag: "Ready",
          task: {
            ...task,
            artifacts: [
              {
                artifactId: "scan-results",
                name: "AI agent readiness scan results",
                parts: [{ data: outcome.data }],
              },
            ],
          },
        } as const;
      case "Missing":
      case "ContractV3":
        return outcome;
      default: {
        const exhaustive: never = outcome;
        return exhaustive;
      }
    }
  });

const TASK_NOT_FOUND = "The requested scan task was not found";
const RESULT_NOT_FOUND = "No scan result was found for the domain";

/** A task as the answer, or the error of a missing document or older contract. */
const taskAnswer = (
  outcome: ScanTaskOutcome,
  notFoundMessage: string,
  wrap: (task: Fields) => unknown,
): HttpServerResponse.HttpServerResponse => {
  switch (outcome._tag) {
    case "Ready":
      return send(200, wrap(outcome.task));
    case "Missing":
      return sendError(404, "TASK_NOT_FOUND", notFoundMessage);
    case "ContractV3":
      return contractV3Error(outcome.domain);
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/** `agent_message/2`. */
const agentMessage = (request: Fields, data: unknown) =>
  Effect.gen(function* () {
    const random = yield* SecureRandomService.SecureRandom;
    const context = request["contextId"];
    return {
      messageId: yield* random.uuidV4(),
      contextId:
        context === undefined || context === null || context === false
          ? yield* random.uuidV4()
          : context,
      role: "ROLE_AGENT",
      parts: [{ data }],
    };
  });

type SkillRequest =
  | { readonly ok: true; readonly message: Fields; readonly skill: string; readonly args: Fields }
  | { readonly ok: false; readonly message: string };

/** `validate_message/1`. */
const validMessage = (message: unknown): message is Fields & { readonly parts: unknown[] } =>
  isFields(message) &&
  typeof message["messageId"] === "string" &&
  message["messageId"] !== "" &&
  message["role"] === "ROLE_USER" &&
  Arr.isArray(message["parts"]) &&
  message["parts"].length > 0;

/** The skill of one message part, or `undefined`. */
const skillOfPart = (
  part: unknown,
): { readonly skill: string; readonly args: Fields } | undefined => {
  const data = isFields(part) ? part["data"] : undefined;
  const skill = isFields(data) ? data["skillId"] : undefined;
  const args = isFields(data) ? data["arguments"] : undefined;
  return typeof skill === "string" && skill !== "" && isFields(args) ? { skill, args } : undefined;
};

/** `validate_message/1` and `extract_skill/1`: the first part with a skill wins. */
const skillRequest = (params: Fields): SkillRequest => {
  const message = params["message"];
  if (!validMessage(message)) {
    return {
      ok: false,
      message: "messageId, ROLE_USER, and at least one message part are required",
    };
  }
  const found = Arr.findFirst(message.parts, (part) => skillOfPart(part) !== undefined).pipe(
    Option.flatMapNullishOr(skillOfPart),
  );
  return Option.match(found, {
    onNone: (): SkillRequest => ({ ok: false, message: "A structured skill request is required" }),
    onSome: ({ skill, args }): SkillRequest => ({ ok: true, message, skill, args }),
  });
};

const scanWebsite = (
  url: string,
  options: ReportOptions,
  ip: string,
  settings: InitiationSettings,
) =>
  Effect.gen(function* () {
    const limiter = yield* ApiRateLimit;
    if (!(yield* limiter.allow(`scan:${ip}`))) {
      return sendError(
        429,
        "RATE_LIMIT_EXCEEDED",
        "Scan limit exceeded. Try again in 60 seconds.",
        { retryAfter: 60 },
        { "retry-after": "60" },
      );
    }
    const initiated = yield* initiateScans([url], { kind: "ip", ip }, settings).pipe(Effect.result);
    if (Result.isFailure(initiated)) {
      const failure = initiated.failure;
      switch (failure._tag) {
        case "@isagentready/api/ScanRateLimited":
          return sendError(
            429,
            "RATE_LIMIT_EXCEEDED",
            `Scan limit exceeded. Try again in ${failure.retryAfterSeconds} seconds.`,
            { retryAfter: failure.retryAfterSeconds },
            {
              "retry-after": String(failure.retryAfterSeconds),
              ...quotaHeaders(settings.limits.scansPerIpPerHour, 0, failure.retryAfterSeconds),
            },
          );
        case "@isagentready/api/ScanValidationFailed":
          return sendError(422, "INVALID_ARGUMENT", failure.message);
        case "@isagentready/api/ScanServiceUnavailable":
          yield* Effect.logWarning("Scan start dependency unavailable").pipe(
            Effect.annotateLogs({ reason: failure.reason, operation: "a2a_scan" }),
          );
          return sendError(
            503,
            "UNAVAILABLE",
            "The scan service is temporarily unavailable. Retry after the number of seconds in Retry-After.",
            { retryAfter: POLL_INTERVAL_SECONDS },
            { "retry-after": String(POLL_INTERVAL_SECONDS) },
          );
        default:
          yield* Effect.logError("Scan creation failed").pipe(
            Effect.annotateLogs({ error: failure._tag, operation: "a2a_scan" }),
          );
          return sendError(422, "INVALID_ARGUMENT", "The scan request could not be created");
      }
    }
    const [first] = initiated.success.scans;
    if (first === undefined) {
      return sendError(422, "INVALID_ARGUMENT", "The scan request could not be created");
    }
    return taskAnswer(
      yield* scanTask(first.scan, first.website.domain, options),
      TASK_NOT_FOUND,
      (task) => ({
        task,
      }),
    );
  });

const getScanResults = (message: Fields, domain: string, options: ReportOptions) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const normalized = yield* publicWebsiteDomain(domain);
    const latest =
      normalized === undefined ? Option.none() : yield* scanning.latestScanByDomain(normalized);
    if (Option.isNone(latest)) {
      return sendError(404, "TASK_NOT_FOUND", RESULT_NOT_FOUND);
    }
    if (latest.value.status === "completed") {
      const outcome = yield* scanResult(latest.value, domain, options);
      switch (outcome._tag) {
        case "Ready":
          return send(200, { message: yield* agentMessage(message, outcome.data) });
        case "Missing":
          return sendError(404, "TASK_NOT_FOUND", RESULT_NOT_FOUND);
        case "ContractV3":
          return contractV3Error(outcome.domain);
        default: {
          const exhaustive: never = outcome;
          return exhaustive;
        }
      }
    }
    return taskAnswer(
      yield* scanTask(latest.value, latest.value.domain, options),
      RESULT_NOT_FOUND,
      (task) => ({
        task,
      }),
    );
  });

const explainCheckpoint = (message: Fields, args: Fields) =>
  Effect.gen(function* () {
    const result = getCheckpoint(yield* checkpointCatalog, args);
    if (Result.isSuccess(result)) {
      return send(200, { message: yield* agentMessage(message, result.success) });
    }
    return result.failure.reason === "not_found"
      ? sendError(404, "CHECKPOINT_NOT_FOUND", result.failure.message)
      : sendError(400, "INVALID_ARGUMENT", result.failure.message);
  });

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value !== "";

const withReportOptions = <E, R>(
  args: Fields,
  run: (options: ReportOptions) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R> => {
  const options = parseReportOptions(args["contract_version"], args["locale"]);
  return Result.isFailure(options)
    ? Effect.succeed(sendError(400, "INVALID_ARGUMENT", options.failure))
    : run(options.success);
};

/** `send_message/2` and `dispatch_skill/4`. */
const sendMessage = (params: Fields, ip: string, settings: InitiationSettings) =>
  Effect.gen(function* () {
    const request = skillRequest(params);
    if (!request.ok) {
      return sendError(400, "INVALID_ARGUMENT", request.message);
    }
    const { message, skill, args } = request;
    if (skill === "scan_website" && typeof args["url"] === "string") {
      const url = args["url"];
      return yield* withReportOptions(args, (options) => scanWebsite(url, options, ip, settings));
    }
    if (skill === "get_scan_results" && nonEmpty(args["domain"])) {
      const domain = args["domain"];
      return yield* withReportOptions(args, (options) => getScanResults(message, domain, options));
    }
    if (skill === "explain_checkpoint" && nonEmpty(args["id"])) {
      return yield* explainCheckpoint(message, args);
    }
    return sendError(400, "UNSUPPORTED_OPERATION", "The requested skill is not supported");
  });

/** Reads one scalar query parameter, or `null` when repeated or structured (`key[]=...`). */
const singleQueryParam = (url: URL, name: string): unknown => {
  if (queryParams(url).param(name)._tag === "Structured") {
    return null;
  }
  const values = url.searchParams.getAll(name);
  if (values.length === 0) {
    return undefined;
  }
  return values.length === 1 ? values[0] : null;
};

/** `get_task/2`. */
const getTask = (id: string, request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    if (!isUuid(id)) {
      return invalidTaskId();
    }
    const url = HttpServerRequest.toURL(request);
    const options = Option.match(url, {
      onNone: () => parseReportOptions(undefined, undefined),
      onSome: (parsed) =>
        parseReportOptions(
          singleQueryParam(parsed, "contract_version"),
          singleQueryParam(parsed, "locale"),
        ),
    });
    if (Result.isFailure(options)) {
      return sendError(400, "INVALID_ARGUMENT", options.failure);
    }
    const detail = yield* (yield* Scanning).getScanDetail(Str.toLowerCase(id));
    if (Option.isNone(detail)) {
      return sendError(404, "TASK_NOT_FOUND", TASK_NOT_FOUND);
    }
    return taskAnswer(
      yield* scanTask(detail.value.scan, detail.value.website.domain, options.success),
      TASK_NOT_FOUND,
      (task) => task,
    );
  });

const withTaskId = (id: string, answer: () => HttpServerResponse.HttpServerResponse) =>
  isUuid(id) ? answer() : invalidTaskId();

const unsupportedStreaming = () =>
  sendError(400, "UNSUPPORTED_OPERATION", "Streaming is not supported by this agent");

const unsupportedPush = (id: string) =>
  withTaskId(id, () =>
    sendError(
      400,
      "PUSH_NOTIFICATION_NOT_SUPPORTED",
      "Push notifications are not supported by this agent",
    ),
  );

/** `task_operation/2`: `{id}:cancel` or `{id}:subscribe`. */
const taskOperation = (operation: string) => {
  // `String.split(operation, ":", parts: 2)`.
  const parts = /^([^:]*):(.*)$/su.exec(operation);
  const id = parts?.[1] ?? operation;
  const action = parts?.[2];
  if (action === "cancel") {
    return withTaskId(id, () =>
      sendError(400, "UNSUPPORTED_OPERATION", "Cancellation is not supported by this agent"),
    );
  }
  if (action === "subscribe") {
    return withTaskId(id, unsupportedStreaming);
  }
  return sendError(400, "UNSUPPORTED_OPERATION", "The task operation is not supported");
};

type A2aServices =
  | ReportServices
  | ApiRateLimit
  | ScanQuota
  | ScanWorkflows
  | ProgressSink
  | SecureRandom.SecureRandom
  | HttpServerRequest.HttpServerRequest
  | ParsedBody;

/** One route of the `:api` scope: JSON clients only. */
const route = (
  answer: (
    params: Readonly<Record<string, string | undefined>>,
  ) => Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    QueryError | ScanDocumentError,
    A2aServices
  >,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!requestAcceptsJson(request)) {
      return notAcceptable();
    }
    return yield* answer(yield* HttpRouter.params);
  }).pipe(Effect.orDie);

const pushRoutes = (method: "GET" | "POST" | "DELETE", path: `/${string}`) =>
  HttpRouter.add(
    method,
    path,
    route((params) => Effect.succeed(unsupportedPush(params["id"] ?? ""))),
  );

/** The routes of `/a2a/v1`, in the order of the Phoenix router. */
const makeA2aRoutes = (settings: InitiationSettings) =>
  Layer.mergeAll(
    HttpRouter.add(
      "POST",
      "/a2a/v1/*",
      route(() =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const path = Option.match(HttpServerRequest.toURL(request), {
            onNone: () => "",
            onSome: (url) =>
              Option.getOrElse(
                Option.liftThrowable(decodeURIComponent)(url.pathname),
                () => url.pathname,
              ),
          });
          const message = /^\/a2a\/v1\/message([^/]*)$/u.exec(path);
          if (message !== null) {
            const operation = message[1] ?? "";
            if (operation === ":send") {
              return yield* sendMessage(yield* readParams, clientIp(request), settings);
            }
            return operation === ":stream"
              ? unsupportedStreaming()
              : sendError(400, "UNSUPPORTED_OPERATION", "The message operation is not supported");
          }
          const task = /^\/a2a\/v1\/tasks\/([^/]+)$/u.exec(path);
          if (task !== null) {
            return taskOperation(task[1] ?? "");
          }
          const push = /^\/a2a\/v1\/tasks\/([^/]+)\/pushNotificationConfigs$/u.exec(path);
          if (push !== null) {
            return unsupportedPush(push[1] ?? "");
          }
          return HttpServerResponse.text("Not Found", {
            status: 404,
            contentType: "text/plain; charset=utf-8",
          });
        }),
      ),
    ),
    HttpRouter.add(
      "GET",
      "/a2a/v1/tasks",
      route(() =>
        Effect.succeed(
          sendError(400, "UNSUPPORTED_OPERATION", "Task listing is not supported by this agent"),
        ),
      ),
    ),
    HttpRouter.add(
      "GET",
      "/a2a/v1/extendedAgentCard",
      route(() =>
        Effect.succeed(
          sendError(
            400,
            "UNSUPPORTED_OPERATION",
            "An extended Agent Card is not supported by this agent",
          ),
        ),
      ),
    ),
    HttpRouter.add(
      "GET",
      "/a2a/v1/tasks/:id",
      route((params) =>
        Effect.flatMap(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
          getTask(params["id"] ?? "", request),
        ),
      ),
    ),
    pushRoutes("GET", "/a2a/v1/tasks/:id/pushNotificationConfigs"),
    pushRoutes("GET", "/a2a/v1/tasks/:id/pushNotificationConfigs/:configId"),
    pushRoutes("DELETE", "/a2a/v1/tasks/:id/pushNotificationConfigs/:configId"),
  );

/** The A2A routes of the Worker. */
export const a2aRoutes: (settings: InitiationSettings) => ReturnType<typeof makeA2aRoutes> =
  makeA2aRoutes;
