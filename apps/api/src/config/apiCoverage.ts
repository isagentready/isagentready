/**
 * Runtime coverage settings of the API Worker for Fallow Cloud (docs/operations/fallow-cloud.md).
 *
 * - Coverage turns on only when the deploy sets an ingest key (`fallow_pub_k1_` or
 *   `fallow_srv_k1_`, bound as a Worker secret via `Config.Redacted`) and a full 40-hex commit
 *   SHA (`FALLOW_COMMIT_SHA`). Local development, test lanes and preview stages have no key.
 * - The beacon of `@fallow-cli/beacon/cloudflare` reads the counters in each isolate and pushes
 *   the deltas to the one `FallowCoverageRelay` Durable Object. The relay sends them to Fallow
 *   Cloud at most once per 30 seconds (or slower when ingest sets a longer pace), so the coverage
 *   ingest rate does not grow with the number of isolates.
 * - Sanitized error groups (from `captureApiRequestError`) and normalized route/5xx counts (from
 *   `apiRouteUsage`) flush directly to ingest on a 30-second isolate throttle with a 5-second
 *   flush timeout so a stalled ingest request never holds `waitUntil` or wedges an isolate.
 */
import type { BeaconConfig, CoveragePayload } from "@fallow-cli/beacon";
import {
  type CloudflareBeacon,
  type CloudflareExecutionContext,
  type CloudflareRelayNamespace,
  createCloudflareBeacon,
} from "@fallow-cli/beacon/cloudflare";
import { captureRequestError, stopErrorCapture, withErrorCapture } from "@fallow-cli/beacon/errors";
import { withErrorBreakdown } from "@fallow-cli/beacon/errors-breakdown";
import type { RouteRequestCount, RouteUsageSample } from "@fallow-cli/beacon/routes";
import { withWallTime } from "@fallow-cli/beacon/wall-time";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";

/** The project of this repository in Fallow Cloud. */
export const FALLOW_PROJECT_ID = "isagentready/isagentready";

/** Default Fallow Cloud ingest endpoint when `FALLOW_API_URL` is unset. */
const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const PUBLISHABLE_INGEST_KEY_PREFIX = "fallow_pub_k1_";
const SERVER_INGEST_KEY_PREFIX = "fallow_srv_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * The API files that run only in the `fetch` isolate. An unhit function in another file goes out
 * as `untracked`: a Durable Object, a Workflow, a Queue consumer, a runner or the Website Worker
 * can run it. The excluded files run in other isolates or hold routes of the test lanes only.
 */
const FETCH_ONLY_DIRECTORIES = [
  "http",
  "a2a",
  "badge",
  "discovery",
  "favicon",
  "mcp",
  "monitoringWeb",
  "pages",
  "scanPage",
];
const OTHER_ISOLATE_FILES = [
  "http/frame/capped.ts",
  "http/frame/inspect.ts",
  "http/frame/problem.ts",
  "favicon/faviconCache.ts",
  "favicon/faviconFetch.ts",
  "scanPage/services.ts",
  "scanPage/testSeed.ts",
  "monitoringWeb/testHooks.ts",
];
const FETCH_ONLY_PATHS: Array<RegExp> = [
  new RegExp(
    `^(?!apps/api/src/(?:${Arr.join(Arr.map(OTHER_ISOLATE_FILES, Str.replaceAll(".", "\\.")), "|")})$)` +
      `apps/api/src/(?:${Arr.join(FETCH_ONLY_DIRECTORIES, "|")})/`,
  ),
];

/** The coverage settings of one API Worker deploy. */
type ApiCoverageSettings = {
  readonly ingestKey: string;
  readonly commitSha: string;
  readonly endpoint: string;
  readonly projectId: string;
};

const isIngestKey = (key: string): boolean =>
  Str.startsWith(PUBLISHABLE_INGEST_KEY_PREFIX)(key) ||
  Str.startsWith(SERVER_INGEST_KEY_PREFIX)(key);

/** Validates raw environment values into coverage settings, or returns null when coverage is off. */
export const apiCoverageSettings = (input: {
  readonly ingestKey: string;
  readonly commitSha: string;
  readonly endpoint: string;
  readonly projectId: string;
}): ApiCoverageSettings | null => {
  const endpoint = Str.trim(input.endpoint);
  const projectId = Str.trim(input.projectId);
  return isIngestKey(input.ingestKey) && COMMIT_SHA.test(input.commitSha)
    ? {
        ingestKey: input.ingestKey,
        commitSha: input.commitSha,
        endpoint: endpoint === "" ? DEFAULT_ENDPOINT : endpoint,
        projectId: projectId === "" ? FALLOW_PROJECT_ID : projectId,
      }
    : null;
};

/**
 * Checks whether deploy-time environment variables carry a valid ingest key and 40-hex commit SHA.
 * Used before reading Effect `Config` during Alchemy's plan phase so an invalid key (such as a
 * full `fallow_live_k1_` key) or an incomplete pair is never bound as a Worker secret.
 */
export const hasValidCoverageEnv = (variables: NodeJS.ProcessEnv): boolean =>
  isIngestKey(variables["FALLOW_INGEST_KEY"] ?? "") &&
  COMMIT_SHA.test(variables["FALLOW_COMMIT_SHA"] ?? "");

/**
 * Reads API Worker coverage settings through Effect `Config`. Alchemy's plan interceptor binds
 * each present `Config` value as a `secret_text` Worker secret, so deploy-time callers guard this
 * read with `hasValidCoverageEnv(process.env)` unless running inside workerd.
 */
export const apiCoverageConfig: Config.Config<ApiCoverageSettings | null> = Config.all({
  ingestKey: Config.option(Config.Redacted("FALLOW_INGEST_KEY")),
  commitSha: Config.option(Config.String("FALLOW_COMMIT_SHA")),
  endpoint: Config.option(Config.String("FALLOW_API_URL")),
  projectId: Config.option(Config.String("FALLOW_PROJECT_ID")),
}).pipe(
  Config.map(({ ingestKey, commitSha, endpoint, projectId }) =>
    apiCoverageSettings({
      ingestKey: Option.match(ingestKey, { onNone: () => "", onSome: Redacted.value }),
      commitSha: Option.getOrElse(commitSha, () => ""),
      endpoint: Option.getOrElse(endpoint, () => ""),
      projectId: Option.getOrElse(projectId, () => ""),
    }),
  ),
);

/**
 * Reads the coverage settings in the Worker. During Alchemy's plan phase, the read checks
 * `process.env` first, so an invalid or full key never binds as a Worker secret.
 */
export const readApiCoverageSettings: Effect.Effect<
  ApiCoverageSettings | null,
  Config.ConfigError
> = Effect.gen(function* () {
  if (!globalThis.__ALCHEMY_RUNTIME__ && !hasValidCoverageEnv(process.env)) {
    return null;
  }
  return yield* apiCoverageConfig;
});

type ErrorGroupPayload = NonNullable<ReturnType<NonNullable<BeaconConfig["beforeSendError"]>>>;

const STATIC_API_ROUTES: ReadonlySet<string> = new Set([
  "/health",
  "/mcp",
  "/mcp/server-card",
  "/openapi.json",
  "/agents.md",
  "/auth.md",
  "/.well-known/agent.json",
  "/.well-known/agent-card.json",
  "/.well-known/agents.json",
  "/.well-known/ai-catalog.json",
  "/.well-known/api-catalog",
  "/.well-known/mcp.json",
  "/.well-known/mcp/server-card.json",
  "/.well-known/agent-skills/index.json",
  "/.well-known/skills/index.json",
  "/api/v1/scan",
  "/api/v1/rankings",
  "/api/v1/discoverability/probe-set",
  "/api/v1/monitoring/sites",
  "/api/v2/rankings",
  "/api/v2/checkpoints",
  "/api/v2/methodology",
  "/api/v2/methodology/changelog",
  "/api/v2/page-scans",
  "/api/v2/page-scans/latest",
  "/a2a/v1/tasks",
  "/a2a/v1/extendedagentcard",
  "/billing/site-audits/webhook",
  "/internal/reports/download",
  "/internal/web/scans",
  "/internal/web/scan-page",
  "/internal/web/scan-target",
  "/internal/web/scan-export",
  "/internal/web/sitemap-domains",
  "/internal/web/report-requests",
  "/internal/web/leads/verify",
  "/internal/web/leads/unsubscribe",
  "/internal/web/page-scan",
  "/internal/web/page-scan-export",
  "/internal/web/page-scans",
  "/internal/web/monitoring/view",
  "/internal/web/monitoring/action",
  "/internal/web/monitoring/link",
  "/internal/web/monitoring/legacy",
  "/internal/web/monitoring/outcome-import",
  "/internal/web/site-audits/offer",
  "/internal/web/site-audits/checkout",
  "/internal/web/site-audits/access",
  "/internal/tools/robots-txt-tester/fetch",
  "/internal/tools/robots-txt-tester/paste",
  "/internal/tools/llms-txt-generator/draft",
  "/internal/tools/structured-data-validator/fetch",
  "/internal/tools/structured-data-validator/paste",
]);

const DYNAMIC_API_ROUTES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/v1\/scan\/[^/]+$/, "/api/v1/scan/:domain"],
  [/^\/api\/v1\/scans\/[^/]+\/progress$/, "/api/v1/scans/:id/progress"],
  [/^\/api\/v1\/scans\/[^/]+\/cancel$/, "/api/v1/scans/:id/cancel"],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/verify$/, "/api/v1/monitoring/sites/:site_id/verify"],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/recovery$/, "/api/v1/monitoring/sites/:site_id/recovery"],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/policy$/, "/api/v1/monitoring/sites/:site_id/policy"],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/policies$/, "/api/v1/monitoring/sites/:site_id/policies"],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/history$/, "/api/v1/monitoring/sites/:site_id/history"],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/runs\/[^/]+\/diff$/,
    "/api/v1/monitoring/sites/:site_id/runs/:run_id/diff",
  ],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/status$/, "/api/v1/monitoring/sites/:site_id/status"],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/channels$/, "/api/v1/monitoring/sites/:site_id/channels"],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/channels\/[^/]+\/rotate-secret$/,
    "/api/v1/monitoring/sites/:site_id/channels/:channel_id/rotate-secret",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/channels\/[^/]+$/,
    "/api/v1/monitoring/sites/:site_id/channels/:channel_id",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/outcome-imports\/search-console$/,
    "/api/v1/monitoring/sites/:site_id/outcome-imports/search-console",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/outcome-imports\/crawler-log$/,
    "/api/v1/monitoring/sites/:site_id/outcome-imports/crawler-log",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/outcome-imports\/[^/]+$/,
    "/api/v1/monitoring/sites/:site_id/outcome-imports/:batch_id",
  ],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+\/outcomes$/, "/api/v1/monitoring/sites/:site_id/outcomes"],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/interventions$/,
    "/api/v1/monitoring/sites/:site_id/interventions",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/interventions\/[^/]+$/,
    "/api/v1/monitoring/sites/:site_id/interventions/:intervention_id",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/discoverability-observations$/,
    "/api/v1/monitoring/sites/:site_id/discoverability-observations",
  ],
  [
    /^\/api\/v1\/monitoring\/sites\/[^/]+\/discoverability-observations\/[^/]+$/,
    "/api/v1/monitoring/sites/:site_id/discoverability-observations/:batch_id",
  ],
  [/^\/api\/v1\/monitoring\/sites\/[^/]+$/, "/api/v1/monitoring/sites/:site_id"],
  [/^\/api\/v2\/scans\/[^/]+\/report$/, "/api/v2/scans/:domain/report"],
  [/^\/api\/v2\/checkpoints\/[^/]+$/, "/api/v2/checkpoints/:id"],
  [/^\/api\/v2\/methodology\/[^/]+\/scoring$/, "/api/v2/methodology/:version/scoring"],
  [/^\/api\/v2\/methodology\/[^/]+$/, "/api/v2/methodology/:version"],
  [/^\/api\/v2\/page-scans\/[^/]+$/, "/api/v2/page-scans/:id"],
  [
    /^\/api\/v2\/benchmarks\/state-of-agent-ready-web\/[^/]+$/,
    "/api/v2/benchmarks/state-of-agent-ready-web/:version",
  ],
  [/^\/badge\/[^/]+$/, "/badge/:file"],
  [/^\/favicon\/[^/]+$/, "/favicon/:domain"],
  [/^\/og\/scan\/[^/]+$/, "/og/scan/:domain"],
  [/^\/\.well-known\/agent-skills\/[^/]+\/skill\.md$/, "/.well-known/agent-skills/:name/SKILL.md"],
  [/^\/pages\/[^/]+\/home$/, "/pages/:locale/home"],
  [/^\/pages\/[^/]+\/compare$/, "/pages/:locale/compare"],
  [/^\/pages\/[^/]+\/rankings$/, "/pages/:locale/rankings"],
  [/^\/pages\/[^/]+\/rankings\/[^/]+$/, "/pages/:locale/rankings/:industry"],
  [
    /^\/pages\/[^/]+\/benchmarks\/state-of-agent-ready-web$/,
    "/pages/:locale/benchmarks/state-of-agent-ready-web",
  ],
  [
    /^\/pages\/[^/]+\/benchmarks\/state-of-agent-ready-web\/[^/]+$/,
    "/pages/:locale/benchmarks/state-of-agent-ready-web/:version",
  ],
  [/^\/internal\/web\/scans\/[^/]+\/state$/, "/internal/web/scans/:id/state"],
  [/^\/internal\/web\/page-scans\/[^/]+\/state$/, "/internal/web/page-scans/:id/state"],
  [
    /^\/internal\/web\/site-audits\/orders\/[^/]+\/state$/,
    "/internal/web/site-audits/orders/:id/state",
  ],
  [
    /^\/internal\/web\/site-audits\/orders\/[^/]+\/recheck$/,
    "/internal/web/site-audits/orders/:id/recheck",
  ],
  [
    /^\/internal\/web\/site-audits\/orders\/[^/]+\/retry$/,
    "/internal/web/site-audits/orders/:id/retry",
  ],
  [
    /^\/internal\/web\/site-audits\/orders\/[^/]+\/resume$/,
    "/internal/web/site-audits/orders/:id/resume",
  ],
  [
    /^\/internal\/web\/site-audits\/orders\/[^/]+\/access-link$/,
    "/internal/web/site-audits/orders/:id/access-link",
  ],
  [
    /^\/internal\/web\/site-audits\/orders\/[^/]+\/export\/[^/]+$/,
    "/internal/web/site-audits/orders/:id/export/:format",
  ],
  [/^\/internal\/web\/site-audits\/orders\/[^/]+$/, "/internal/web/site-audits/orders/:id"],
  [
    /^\/a2a\/v1\/tasks\/[^/]+\/pushnotificationconfigs\/[^/]+$/,
    "/a2a/v1/tasks/:id/pushNotificationConfigs/:configId",
  ],
  [
    /^\/a2a\/v1\/tasks\/[^/]+\/pushnotificationconfigs$/,
    "/a2a/v1/tasks/:id/pushNotificationConfigs",
  ],
  [/^\/a2a\/v1\/tasks\/[^/]+$/, "/a2a/v1/tasks/:id"],
  [/^\/a2a\/v1\/.+$/, "/a2a/v1/*"],
];

/**
 * Normalizes a request pathname into a low-cardinality route pattern without domains, scan IDs,
 * or tokens. Unknown paths return null so probe traffic never pollutes route analytics.
 */
export const normalizeApiRoutePattern = (rawPath: string): string | null => {
  const withoutQuery = Str.split(rawPath, "?")[0] ?? rawPath;
  const trimmed = withoutQuery.length > 1 ? Str.replace(/\/+$/u, "")(withoutQuery) : withoutQuery;
  const lower = Str.toLowerCase(trimmed);
  if (STATIC_API_ROUTES.has(lower)) {
    return lower;
  }
  const matched = Arr.findFirst(DYNAMIC_API_ROUTES, ([pattern]) => pattern.test(lower));
  return Option.match(matched, {
    onNone: () => null,
    onSome: ([, template]) => template,
  });
};

/**
 * Strips free-text error messages from API Worker error groups so tokens, e-mail addresses,
 * query strings, and scanned domains never leave the Worker.
 */
export const sanitizeApiErrorGroup = (group: ErrorGroupPayload): ErrorGroupPayload => ({
  ...group,
  message: group.type,
});

/** Records an unhandled request defect under its HTTP method and normalized route pattern. */
export const captureApiRequestError = (defect: unknown, method: string, path: string): void => {
  const pattern = normalizeApiRoutePattern(path);
  captureRequestError(defect, pattern === null ? undefined : { route: `${method} ${pattern}` });
};

const ISOLATE_FLUSH_INTERVAL_MS = 30_000;
const ROUTE_FLUSH_TIMEOUT_MS = 5_000;
const ROUTE_USAGE_MAX_ROUTES = 200;

/**
 * The isolate beacon of the API Worker, or null when coverage is off. Without a relay binding
 * the Worker sends nothing: no isolate sends coverage to ingest directly. Error groups travel
 * directly to ingest as required by `@fallow-cli/beacon/cloudflare`.
 */
export const apiCoverageBeacon = (
  settings: ApiCoverageSettings | null,
  relay: CloudflareRelayNamespace | null,
): CloudflareBeacon | null => {
  if (settings === null || relay === null) {
    return null;
  }
  const onRuntimeMismatch: NonNullable<BeaconConfig["onRuntimeMismatch"]> = (detail) => {
    // Ignore missing global error hooks when Workers lack them; captureRequestError still works.
    if (detail.reason === "error-capture-unavailable") {
      return;
    }
    Effect.runSync(Effect.logError(`Fallow Cloud coverage is off in api-worker: ${detail.reason}`));
  };
  const enhanced = withWallTime(
    withErrorCapture(
      withErrorBreakdown({
        apiKey: settings.ingestKey,
        commitSha: settings.commitSha,
        projectId: settings.projectId,
        endpoint: settings.endpoint,
        coverageOrigin: "production",
        runtimeSurface: "api-worker",
        captureWallTime: true,
        beforeSendError: sanitizeApiErrorGroup,
        onRuntimeMismatch,
      }),
    ),
  );
  const beacon = createCloudflareBeacon({
    apiKey: settings.ingestKey,
    commitSha: settings.commitSha,
    projectId: settings.projectId,
    endpoint: settings.endpoint,
    coverageOrigin: "production",
    runtimeSurface: "api-worker",
    relay,
    // One push in each interval for each isolate, matching the 30-second minimum relay interval.
    minFlushIntervalMs: ISOLATE_FLUSH_INTERVAL_MS,
    neverCalledPaths: FETCH_ONLY_PATHS,
    ...(enhanced.wallTimeSource === undefined ? {} : { wallTimeSource: enhanced.wallTimeSource }),
    ...(enhanced.errorSource === undefined ? {} : { errorSource: enhanced.errorSource }),
    ...(enhanced.hasPendingErrors === undefined
      ? {}
      : { hasPendingErrors: enhanced.hasPendingErrors }),
    onRuntimeMismatch,
  });
  return {
    recordRequest: (context) => beacon.recordRequest(context),
    flush: (context) => beacon.flush(context),
    stop: () => {
      stopErrorCapture(enhanced);
      beacon.stop();
    },
  };
};

/** Isolate-scoped route traffic and 5xx counter for the API Worker. */
type ApiRouteTracker = {
  readonly record: (
    method: string,
    path: string,
    status: number,
    context: CloudflareExecutionContext,
  ) => void;
  readonly stop: () => void;
};

const sendRouteSample = (
  settings: ApiCoverageSettings,
  sample: RouteUsageSample,
  flushTimeoutMs: number,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const timestamp = DateTime.formatIso(yield* DateTime.now);
    const payloadId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
    const payload = {
      payloadId,
      projectId: settings.projectId,
      environment: "production",
      runtimeSurface: "api-worker",
      commitSha: settings.commitSha,
      timestamp,
      coverageSource: "istanbul",
      coverageOrigin: "production",
      functions: [],
      routeUsage: sample,
    } satisfies CoveragePayload;
    const request = yield* HttpClientRequest.post(`${settings.endpoint}/v1/ingest`).pipe(
      HttpClientRequest.bearerToken(Redacted.make(settings.ingestKey)),
      HttpClientRequest.bodyJson({
        batch: [payload],
      }),
    );
    const client = yield* HttpClient.HttpClient;
    yield* client.execute(request);
  }).pipe(
    Effect.provide(Layer.merge(FetchHttpClient.layer, SecureRandom.layerWebCrypto)),
    Effect.timeoutOption(`${flushTimeoutMs} millis`),
    Effect.ignore,
  );

/**
 * Tracks normalized API Worker route counts and 5xx responses without background timers, flushing
 * inside `ctx.waitUntil` at most once per 30 seconds per isolate with a bounded 5-second timeout.
 * Each flush is an independent single-attempt request so a slow or failing ingest response cannot
 * stall subsequent flushes in the isolate.
 */
export const apiRouteUsage = (
  settings: ApiCoverageSettings | null,
  flushTimeoutMs: number = ROUTE_FLUSH_TIMEOUT_MS,
): ApiRouteTracker | null => {
  if (settings === null) {
    return null;
  }
  const counts = new Map<string, RouteRequestCount>();
  let otherRequests = 0;
  let otherServerErrors = 0;
  let lastFlushAt: number | null = null;
  let stopped = false;

  const drain = (): RouteUsageSample | null => {
    if (counts.size === 0 && otherRequests === 0) {
      return null;
    }
    const sample: RouteUsageSample = {
      routes: [...counts.values()],
      otherRequests,
      ...(otherServerErrors > 0 ? { otherServerErrors } : {}),
      source: "server",
    };
    counts.clear();
    otherRequests = 0;
    otherServerErrors = 0;
    return sample;
  };

  const increment = (verb: string, pattern: string, isServerError: number): void => {
    const key = `${verb} ${pattern}`;
    const existing = counts.get(key);
    if (existing !== undefined) {
      existing.requests += 1;
      existing.serverErrors = (existing.serverErrors ?? 0) + isServerError;
      return;
    }
    if (counts.size < ROUTE_USAGE_MAX_ROUTES) {
      counts.set(key, {
        route: pattern,
        method: verb,
        requests: 1,
        serverErrors: isServerError,
      });
      return;
    }
    otherRequests += 1;
    otherServerErrors += isServerError;
  };

  const maybeFlush = (context: CloudflareExecutionContext): void => {
    const now = Effect.runSync(Clock.currentTimeMillis);
    if (lastFlushAt !== null && now - lastFlushAt < ISOLATE_FLUSH_INTERVAL_MS) {
      return;
    }
    lastFlushAt = now;
    context.waitUntil(
      Promise.resolve().then(() => {
        const sample = drain();
        return sample === null
          ? Promise.resolve()
          : Effect.runPromise(sendRouteSample(settings, sample, flushTimeoutMs));
      }),
    );
  };

  return {
    record: (method, path, status, context) => {
      if (stopped) {
        return;
      }
      const pattern = normalizeApiRoutePattern(path);
      if (pattern === null) {
        return;
      }
      increment(Str.toUpperCase(method), pattern, status >= 500 && status < 600 ? 1 : 0);
      maybeFlush(context);
    },
    stop: () => {
      stopped = true;
      counts.clear();
    },
  };
};

/** The two entry points of the relay object of `@fallow-cli/beacon/cloudflare-relay`. */
type CoverageRelayHandlers = {
  readonly fetch: (request: Request) => Promise<Response>;
  readonly alarm: () => Promise<void>;
};

/** The relay answers this status when it sends nothing more: each isolate stops its beacon. */
const RELAY_STOPPED_STATUS = 410;

/**
 * The relay of the current deploy. The relay stores the key and the endpoint of each push. After
 * a deploy without coverage settings, the relay takes no push and sends no stored batch.
 */
export const gatedCoverageRelay = (
  relay: CoverageRelayHandlers,
  settings: ApiCoverageSettings | null,
): CoverageRelayHandlers =>
  settings === null
    ? {
        fetch: () => Promise.resolve(new Response(null, { status: RELAY_STOPPED_STATUS })),
        alarm: () => Promise.resolve(),
      }
    : relay;
