/**
 * The tool calls of the MCP endpoint. Port of `dispatch_tool/4` and its
 * helpers in `IsagentreadyWeb.McpController`.
 *
 * - `scan_website` and `compare_websites` start scans: they take the burst
 *   limit of the scan endpoints (20 per minute per address) and the hourly
 *   scan quota, as `POST /api/v1/scan`.
 * - The text of a scanned site reaches the client only inside the
 *   structured report of `packages/report`, which bounds and neutralizes it.
 * - The monitoring tools read the owner data with the token check of
 *   `packages/monitoring` (`monitoringTools.ts`).
 */
import { Rankings, GRADE_RANGES, type GradeRange } from "@isagentready/db/Rankings";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { McpEvents } from "@isagentready/db/McpEvents";
import type { Monitoring } from "@isagentready/db/Monitoring";
import { Scanning } from "@isagentready/db/Scanning";
import {
  checkpointStats,
  getCheckpoint,
  listCheckpoints,
  methodologyDocument,
} from "@isagentready/report/checkpoint-query";
import { isContractV4Scan } from "@isagentready/report/generation";
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import type { Locale } from "@isagentready/report/routes";
import { buildV4 } from "@isagentready/report/v4";
import { industrySlugToName } from "@isagentready/scanner/taxonomy";
import * as Arr from "effect/Array";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { baseUrlOf, type Site } from "../discovery/sites.ts";
import { ApiRateLimit } from "../http/handlers/scanHandlers.ts";
import {
  checkpointCatalog,
  loadReadableScan,
  pageBuilder,
  reportBuilder,
} from "../reports/builder.ts";
import { type ComparisonOutcome, fetchOrStartComparison } from "../scans/comparison.ts";
import { type InitiationSettings, initiateScans, type ScanWorkflows } from "../scans/initiation.ts";
import type { ProgressSink } from "../scans/pipeline.ts";
import type { ScanQuota } from "../scans/quota.ts";
import { publicDomain } from "../scans/target.ts";
import { publicWebsiteDomain } from "../scans/websiteDomain.ts";
import { APP_ENTRIES, type McpScope } from "./agentContract.ts";
import { monitoringTool } from "./monitoringTools.ts";
import { rateLimited, reasonedToolError, toolError, toolJson } from "./results.ts";
import { type Fields, isFields } from "./protocol.ts";

/** What a tool call knows of its request. */
export interface ToolContext {
  readonly site: Site;
  readonly clientIp: string;
  /** `bearer_token/1`: the token of `Authorization: Bearer <token>`, or `""`. */
  readonly bearer: string;
  readonly scope: McpScope;
  readonly settings: InitiationSettings;
  /** `_meta["openai/locale"]` of the tool call: the language of the person, when the host gives it. */
  readonly callLocale?: string | undefined;
}

/** `internal_tool_error/2` with the contracts of `PublicError`. */
const internalToolError = (code: "scan_failed" | "comparison_failed"): Fields => {
  const message =
    code === "scan_failed"
      ? "The scan could not be started."
      : "The comparison could not be completed.";
  return {
    content: [{ type: "text", text: message }],
    structuredContent: { error: { code, message } },
    isError: true,
  };
};

const BURST_LIMITED = rateLimited(60);

/**
 * Logs a tool call that a limit refused. The answer to the client is an HTTP 200 with a tool error,
 * so no status shows it. `hourly` is the scan quota of the client address. The line holds no address.
 */
const logRefused = (tool: "scan_website" | "compare_websites", bucket: "burst" | "hourly") =>
  Effect.logInfo("MCP call refused").pipe(Effect.annotateLogs({ tool, bucket }));

/** The burst limit of the scan endpoints, with the key of `POST /api/v1/scan`. */
const burstAllowed = (context: ToolContext) =>
  Effect.flatMap(Effect.service(ApiRateLimit), (limiter) =>
    limiter.allow(`scan:${context.clientIp}`),
  );

/** The `not_found` state of `call_get_scan_results/3`. */
const notFound = (domain: string): Fields =>
  toolJson({
    state: "not_found",
    domain,
    message: `No scan found for ${domain}. Use the scan_website tool to start a scan.`,
    report_url: null,
  });

type ContractVersion = "3.2" | "4.0";

interface ReportRequestOptions {
  readonly contractVersion: ContractVersion;
  readonly locale: Locale;
  readonly onlyFailing: boolean;
}

const isFailingStatus = (status: string): boolean => status === "fail" || status === "partial";

const onlyFailingV4 = (report: ReportV4): ReportV4 => ({
  ...report,
  categories: Arr.map(report.categories, (category) => ({
    ...category,
    checkpoints: Arr.filter(category.checkpoints, (checkpoint) =>
      isFailingStatus(checkpoint.status),
    ),
  })),
  panels: Arr.map(report.panels, (panel) => ({
    ...panel,
    checkpoints: Arr.filter(panel.checkpoints, (checkpoint) => isFailingStatus(checkpoint.status)),
  })),
});

const parseContractVersion = (value: unknown): Result.Result<ContractVersion, string> => {
  if (value === undefined || value === "3.2") {
    return Result.succeed("3.2");
  }
  return value === "4.0"
    ? Result.succeed("4.0")
    : Result.fail("contract_version must be 3.2 or 4.0");
};

const parseLocale = (value: unknown): Result.Result<Locale, string> => {
  if (value === undefined || value === "en") {
    return Result.succeed("en");
  }
  return value === "nl" ? Result.succeed("nl") : Result.fail("locale must be en or nl");
};

const parseOnlyFailing = (value: unknown): Result.Result<boolean, string> =>
  value === undefined || typeof value === "boolean"
    ? Result.succeed(value === true)
    : Result.fail("only_failing must be a boolean");

const reportOptions = (args: Fields): Result.Result<ReportRequestOptions, string> =>
  Result.flatMap(parseContractVersion(args["contract_version"]), (contractVersion) =>
    Result.flatMap(parseLocale(args["locale"]), (locale) =>
      Result.map(parseOnlyFailing(args["only_failing"]), (onlyFailing) => ({
        contractVersion,
        locale,
        onlyFailing,
      })),
    ),
  );

/** `canonical_report/4`: the v3 or opt-in v4 report of a completed scan. */
const canonicalReport = (scanId: string, domain: string, options: ReportRequestOptions) =>
  Effect.gen(function* () {
    const loaded = yield* loadReadableScan(scanId);
    if (Option.isNone(loaded)) {
      // `GET /api/v1/scan/{domain}` answers 404 for the same case.
      yield* Effect.logError("Completed scan without a document").pipe(
        Effect.annotateLogs({ scan: scanId }),
      );
      return notFound(domain);
    }
    if (options.contractVersion === "4.0") {
      if (!isContractV4Scan(loaded.value.scan)) {
        const canonical = publicDomain(domain) ?? domain;
        return reasonedToolError(
          `The latest scan of ${canonical} uses report contract 3.2. Request contract_version "3.2" or omit contract_version.`,
          { code: "report_contract" },
        );
      }
      const { builder, catalog, texts } = yield* pageBuilder(true);
      const report = yield* Effect.orDie(
        Effect.fromResult(
          buildV4(builder, { texts, catalog }, loaded.value.scan, domain, {
            locale: options.locale,
          }),
        ),
      );
      return toolJson(options.onlyFailing ? onlyFailingV4(report) : report);
    }
    const builder = yield* reportBuilder;
    const report = builder.buildV3(loaded.value.scan, domain, {
      locale: options.locale,
      ...(options.onlyFailing ? { checkpoints: "failing" } : {}),
    });
    return toolJson(yield* Effect.orDie(Effect.fromResult(report)));
  });

/** `call_scan_website/2`. */
const scanWebsite = (url: string, options: ReportRequestOptions, context: ToolContext) =>
  Effect.gen(function* () {
    if (!(yield* burstAllowed(context))) {
      yield* logRefused("scan_website", "burst");
      return BURST_LIMITED;
    }
    const initiated = yield* initiateScans(
      [url],
      { kind: "ip", ip: context.clientIp },
      context.settings,
    ).pipe(Effect.result);
    if (Result.isFailure(initiated)) {
      const failure = initiated.failure;
      switch (failure._tag) {
        case "@isagentready/api/ScanRateLimited":
          yield* logRefused("scan_website", "hourly");
          return rateLimited(failure.retryAfterSeconds);
        case "@isagentready/api/ScanValidationFailed":
          return reasonedToolError(`Invalid URL: ${failure.message}`, { code: "invalid_url" });
        default:
          yield* Effect.logError("Scan creation failed").pipe(
            Effect.annotateLogs({ error: failure._tag, operation: "mcp_tool_call" }),
          );
          return internalToolError("scan_failed");
      }
    }
    const [first] = initiated.success.scans;
    if (first === undefined) {
      return internalToolError("scan_failed");
    }
    const domain = first.website.domain;
    if (first.state === "cooldown") {
      return yield* canonicalReport(first.scan.id, domain, { ...options, onlyFailing: false });
    }
    return toolJson({
      state: "started",
      domain,
      message: `Scan started for ${domain}. The scan is now running and typically takes 15-30 seconds.`,
      report_url: `${baseUrlOf(context.site)}/scan/${domain}`,
    });
  });

/** `call_get_scan_results/3`. */
const getScanResults = (domain: string, options: ReportRequestOptions) =>
  Effect.gen(function* () {
    const normalized = yield* publicWebsiteDomain(domain);
    const scanning = yield* Scanning;
    const latest =
      normalized === undefined ? Option.none() : yield* scanning.latestScanByDomain(normalized);
    if (Option.isSome(latest) && latest.value.status === "completed") {
      return yield* canonicalReport(latest.value.id, domain, options);
    }
    if (
      Option.isSome(latest) &&
      (latest.value.status === "pending" || latest.value.status === "running")
    ) {
      const status = latest.value.status;
      return toolJson({
        state: status,
        domain,
        message: `Scan for ${domain} is currently ${status}. Try again in a few seconds for results.`,
        report_url: null,
      });
    }
    return notFound(domain);
  });

/** A time of a `utc_datetime_usec` column as Phoenix encodes it. */
const isoMicros = (millis: number | null): string | null =>
  millis === null
    ? null
    : Str.replace(/Z$/u, "000Z")(DateTime.formatIso(DateTime.makeUnsafe(millis)));

const GRADE_RANGE_NAMES: ReadonlyArray<string> = Record.keys(GRADE_RANGES);

const isGradeRange = (value: string): value is GradeRange => Arr.contains(GRADE_RANGE_NAMES, value);

const isAbsent = (value: unknown): boolean => value === undefined || value === null;

/** `ranking_limit/1`. */
const rankingLimit = (value: unknown): Result.Result<number, string> =>
  isAbsent(value)
    ? Result.succeed(50)
    : typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100
      ? Result.succeed(value)
      : Result.fail("limit must be an integer between 1 and 100");

/** `ranking_grade_range/1`. */
const rankingGradeRange = (value: unknown): Result.Result<GradeRange | undefined, string> =>
  isAbsent(value)
    ? Result.succeed(undefined)
    : typeof value === "string" && isGradeRange(value)
      ? Result.succeed(value)
      : Result.fail("grade_range must be high, mid, or low");

/** `ranking_industry/1`: the industry name of a slug. */
const rankingIndustry = (value: unknown): Result.Result<string | undefined, string> => {
  if (isAbsent(value)) {
    return Result.succeed(undefined);
  }
  if (typeof value !== "string") {
    return Result.fail("industry must be a string");
  }
  const name = industrySlugToName(value);
  return name === null ? Result.fail("unknown industry slug") : Result.succeed(name);
};

/** The options of `call_get_rankings/1`, or the first error message. */
const rankingArguments = (args: Fields) =>
  Result.flatMap(rankingLimit(args["limit"]), (limit) =>
    Result.flatMap(rankingGradeRange(args["grade_range"]), (gradeRange) =>
      Result.map(rankingIndustry(args["industry"]), (industry) => ({
        perPage: limit,
        ...(gradeRange === undefined ? {} : { gradeRange }),
        ...(industry === undefined ? {} : { industry }),
      })),
    ),
  );

/** `call_get_rankings/1`. */
const getRankings = (args: Fields) =>
  Effect.gen(function* () {
    const options = rankingArguments(args);
    if (Result.isFailure(options)) {
      return toolError(options.failure);
    }
    const page = yield* (yield* Rankings).summaries(options.success);
    return toolJson({
      rankings: Arr.map(page.entries, (entry) => ({
        domain: entry.domain,
        overall_score: entry.ranking_overall_score,
        letter_grade: entry.ranking_letter_grade,
        methodology_version: entry.methodology_version ?? "legacy",
        completed_at: isoMicros(entry.completed_at),
      })),
      total: page.total,
    });
  });

/** Compact projection of one checkpoint definition for list and methodology overview calls. */
const compactCheckpointSummary = (value: unknown): unknown => {
  if (!isFields(value)) {
    return value;
  }
  const aggregate = value["aggregate"];
  const rates = isFields(aggregate) ? aggregate["rates"] : undefined;
  const lifecycle = value["lifecycle"];
  const retired = isFields(lifecycle) ? lifecycle["retired"] : undefined;
  return {
    id: value["id"],
    legacy_id: value["legacy_id"],
    name: value["name"],
    stage: value["stage"],
    strength: value["strength"],
    category: value["category"],
    ar_practice_ids: value["ar_practice_ids"],
    ar_mapping: value["ar_mapping"],
    ...(typeof retired === "string" ? { retired } : {}),
    ...(rates === undefined ? {} : { rates }),
  };
};

const compactCheckpoints = (value: unknown): unknown => {
  if (!isFields(value) || !Arr.isArray(value["checkpoints"])) {
    return value;
  }
  return {
    ...value,
    checkpoints: Arr.map(value["checkpoints"], compactCheckpointSummary),
    hint: "Call get_checkpoint with a checkpoint id for full fix steps, code examples, and verify commands.",
  };
};

/** Compacts inline checkpoints on `get_methodology` only for the `spec` document. */
const compactMethodology =
  (args: Fields) =>
  (value: unknown): unknown => {
    const doc = args["document"];
    return doc === undefined || doc === "spec" ? compactCheckpoints(value) : value;
  };

/** `query_result/1` of a checkpoint query. */
const queryResult = <A>(
  result: Result.Result<A, { readonly message: string }>,
  project: (value: unknown) => unknown = (value) => value,
): Fields =>
  Result.match(result, {
    onFailure: (error) => toolError(error.message),
    onSuccess: (value) => toolJson(project(value)),
  });

/** The tool result of a failed comparison start. */
const comparisonFailure = (
  failure: { readonly _tag: string } & Partial<{
    readonly retryAfterSeconds: number;
    readonly message: string;
  }>,
) => {
  if (failure._tag === "@isagentready/api/ScanRateLimited") {
    return Effect.as(
      logRefused("compare_websites", "hourly"),
      rateLimited(failure.retryAfterSeconds ?? 0),
    );
  }
  if (failure._tag === "@isagentready/api/ScanValidationFailed") {
    return Effect.succeed(reasonedToolError(failure.message ?? "", { code: "invalid_url" }));
  }
  return Effect.as(
    Effect.logError("Comparison failed").pipe(
      Effect.annotateLogs({ error: failure._tag, operation: "mcp_tool_call" }),
    ),
    internalToolError("comparison_failed"),
  );
};

/** The tool result of a comparison outcome. */
const comparisonResult = (outcome: ComparisonOutcome): Fields => {
  switch (outcome._tag) {
    case "Refused":
      return reasonedToolError(outcome.message, { code: "invalid_url" });
    case "Running":
      return toolJson(outcome.state);
    case "Ready":
      return toolJson(outcome.comparison);
    case "Unavailable":
      return internalToolError("comparison_failed");
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

/**
 * `compare_websites`: `Comparison.fetch_or_start/3`. A comparison can start
 * two scans, so it takes two burst tokens, as two calls of
 * `POST /api/v1/scan` do.
 */
const compareWebsites = (urlA: string, urlB: string, context: ToolContext) =>
  Effect.gen(function* () {
    if (!(yield* burstAllowed(context)) || !(yield* burstAllowed(context))) {
      yield* logRefused("compare_websites", "burst");
      return BURST_LIMITED;
    }
    const outcome = yield* fetchOrStartComparison(
      urlA,
      urlB,
      { kind: "ip", ip: context.clientIp },
      context.settings,
    ).pipe(Effect.result);
    return Result.isFailure(outcome)
      ? yield* comparisonFailure(outcome.failure)
      : comparisonResult(outcome.success);
  });

const text = (args: Fields, key: string): string => {
  const value = args[key];
  return typeof value === "string" ? value : "";
};

/** The services that a tool call uses. */
export type ToolServices =
  | Scanning
  | ScanDocumentStore
  | Benchmarks
  | Rankings
  | ApiRateLimit
  | ScanQuota
  | ScanWorkflows
  | ProgressSink
  | Monitoring
  | McpEvents
  | SecureRandom.SecureRandom;

type Tool = (
  args: Fields,
  context: ToolContext,
) => Effect.Effect<Fields, QueryError | ScanDocumentError, ToolServices>;

const checkpointTool =
  (
    query: (
      catalog: Effect.Success<typeof checkpointCatalog>,
      args: Fields,
    ) => Result.Result<unknown, { readonly message: string }>,
    project?: (args: Fields) => (value: unknown) => unknown,
  ): Tool =>
  (args) =>
    Effect.map(checkpointCatalog, (catalog) =>
      queryResult(query(catalog, args), project === undefined ? undefined : project(args)),
    );

const ownerTool =
  (name: string): Tool =>
  (args, context) =>
    monitoringTool(name, args, context.bearer);

const withReportOptions =
  (
    run: (
      args: Fields,
      options: ReportRequestOptions,
      context: ToolContext,
    ) => Effect.Effect<Fields, QueryError | ScanDocumentError, ToolServices>,
  ): Tool =>
  (args, context) => {
    const options = reportOptions(args);
    return Result.isFailure(options)
      ? Effect.succeed(toolError(options.failure))
      : run(args, options.success, context);
  };

/**
 * An entry tool of the app view. It reads no data and takes no quota. The text
 * is for a client that shows no views.
 */
const openApp =
  (name: keyof typeof APP_ENTRIES): Tool =>
  (_args, context) =>
    Effect.succeed({
      content: [
        {
          type: "text",
          text: `IsAgentReady measures how well AI agents can find, read and use a website. This client shows no view, so use the tools scan_website and get_scan_results, or open ${baseUrlOf(context.site)}.`,
        },
      ],
      structuredContent: { entry: APP_ENTRIES[name] },
      // The view reads the locale here when the host context has none.
      ...(context.callLocale === undefined
        ? {}
        : { _meta: { "openai/locale": context.callLocale } }),
    });

/** `dispatch_tool/4`: each tool of the MCP channel. */
const TOOLS: Readonly<Record<string, Tool>> = {
  scan_website: withReportOptions((args, options, context) =>
    scanWebsite(text(args, "url"), options, context),
  ),
  get_scan_results: withReportOptions((args, options) =>
    getScanResults(text(args, "domain"), options),
  ),
  list_checkpoints: checkpointTool(listCheckpoints, () => compactCheckpoints),
  get_checkpoint: checkpointTool(getCheckpoint),
  get_methodology: checkpointTool(methodologyDocument, compactMethodology),
  get_checkpoint_stats: checkpointTool(checkpointStats),
  get_rankings: (args) => getRankings(args),
  compare_websites: (args, context) =>
    compareWebsites(text(args, "url_a"), text(args, "url_b"), context),
  open_scanner: openApp("open_scanner"),
  open_scanner_in_chat: openApp("open_scanner_in_chat"),
  get_monitoring_history: ownerTool("get_monitoring_history"),
  get_monitoring_diff: ownerTool("get_monitoring_diff"),
  get_monitoring_policy: ownerTool("get_monitoring_policy"),
  get_monitoring_status: ownerTool("get_monitoring_status"),
};

/** `dispatch_tool/4` for a validated tool call of the MCP channel. */
export const callTool = (
  name: string,
  args: Fields,
  context: ToolContext,
): Effect.Effect<Fields, QueryError | ScanDocumentError, ToolServices> => {
  const tool = TOOLS[name];
  return tool === undefined
    ? Effect.succeed(toolError(`Unknown tool: ${name}`))
    : tool(args, context);
};
