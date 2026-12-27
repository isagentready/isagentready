/**
 * Runtime coverage settings of the API Worker for Fallow Cloud (docs/operations/fallow-cloud.md).
 *
 * - Coverage turns on only when the deploy sets an ingest key (`fallow_pub_k1_` or
 *   `fallow_srv_k1_`, bound as a Worker secret via `Config.Redacted`) and a full 40-hex commit
 *   SHA (`FALLOW_COMMIT_SHA`). Local development, test lanes and preview stages have no key.
 * - The beacon of `@fallow-cli/beacon/cloudflare` reads the counters in each isolate and pushes
 *   the deltas to the one `FallowCoverageRelay` Durable Object. The relay sends them to Fallow
 *   Cloud at most once per 30 seconds (or slower when ingest sets a longer pace), so the ingest
 *   rate does not grow with the number of isolates.
 */
import type { BeaconConfig } from "@fallow-cli/beacon";
import {
  type CloudflareBeacon,
  type CloudflareExecutionContext,
  type CloudflareRelayNamespace,
  createCloudflareBeacon,
} from "@fallow-cli/beacon/cloudflare";
import { captureRequestError, stopErrorCapture, withErrorCapture } from "@fallow-cli/beacon/errors";
import { withErrorBreakdown } from "@fallow-cli/beacon/errors-breakdown";
import { createRouteUsage, type RouteUsage } from "@fallow-cli/beacon/routes";
import { withWallTime } from "@fallow-cli/beacon/wall-time";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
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
  "/api/v1/scans",
  "/api/v1/page-scans",
  "/api/v1/rankings",
  "/api/v1/compare",
  "/api/v1/health",
  "/api/v1/audits",
  "/api/v1/benchmarks",
  "/health",
  "/health/detailed",
  "/mcp",
  "/mcp/server-card",
  "/a2a",
  "/agents.md",
  "/auth.md",
  "/.well-known/agent-card.json",
  "/.well-known/agent.json",
  "/.well-known/api-catalog",
  "/.well-known/mcp/server-card.json",
  "/.well-known/oauth-protected-resource",
  "/.well-known/openid-configuration",
]);

const DYNAMIC_API_ROUTES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/api\/v1\/scans\/[^/]+\/progress$/, "/api/v1/scans/:id/progress"],
  [/^\/api\/v1\/scans\/[^/]+\/export$/, "/api/v1/scans/:id/export"],
  [/^\/api\/v1\/scans\/[^/]+$/, "/api/v1/scans/:id"],
  [/^\/api\/v1\/page-scans\/[^/]+$/, "/api/v1/page-scans/:id"],
  [/^\/api\/v1\/sites\/[^/]+\/badge$/, "/api/v1/sites/:domain/badge"],
  [/^\/api\/v1\/sites\/[^/]+$/, "/api/v1/sites/:domain"],
  [/^\/api\/v1\/audits\/[^/]+\/report$/, "/api/v1/audits/:id/report"],
  [/^\/api\/v1\/audits\/[^/]+$/, "/api/v1/audits/:id"],
  [/^\/api\/v1\/reports\/[^/]+$/, "/api/v1/reports/:id"],
  [/^\/badge\/[^/]+$/, "/badge/:domain"],
  [/^\/favicon\/[^/]+$/, "/favicon/:domain"],
  [/^\/a2a\/[^/]+$/, "/a2a/:action"],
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
    // Cloudflare Workers lack process.on and window.addEventListener; captureRequestError still works.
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
    ...(enhanced.errorSource === undefined ? {} : { errorSource: enhanced.errorSource }),
    ...(enhanced.hasPendingErrors === undefined
      ? {}
      : { hasPendingErrors: enhanced.hasPendingErrors }),
    ...(enhanced.wallTimeSource === undefined ? {} : { wallTimeSource: enhanced.wallTimeSource }),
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

/**
 * Tracks normalized API Worker route counts and 5xx responses without background timers, flushing
 * inside `ctx.waitUntil` at most once per 30 seconds per isolate.
 */
export const apiRouteUsage = (settings: ApiCoverageSettings | null): ApiRouteTracker | null => {
  if (settings === null) {
    return null;
  }
  const usage: RouteUsage = createRouteUsage({
    apiKey: settings.ingestKey,
    commitSha: settings.commitSha,
    projectId: settings.projectId,
    endpoint: settings.endpoint,
    coverageOrigin: "production",
    runtimeSurface: "api-worker",
    flushIntervalMs: 0,
    onRuntimeMismatch: (detail) => {
      Effect.runSync(
        Effect.logError(`Fallow Cloud route usage is off in api-worker: ${detail.reason}`),
      );
    },
  });
  usage.start();
  let lastFlushAt: number | null = null;
  return {
    record: (method, path, status, context) => {
      const pattern = normalizeApiRoutePattern(path);
      if (pattern === null) {
        return;
      }
      usage.trackRoute(pattern, method, status);
      const now = Effect.runSync(Clock.currentTimeMillis);
      if (lastFlushAt === null || now - lastFlushAt >= ISOLATE_FLUSH_INTERVAL_MS) {
        lastFlushAt = now;
        context.waitUntil(
          Promise.resolve()
            .then(() => usage.flush())
            .catch(() => undefined),
        );
      }
    },
    stop: () => {
      usage.stop();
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
