/**
 * Runtime coverage of the API Worker for Fallow Cloud (docs/operations/fallow-cloud.md).
 *
 * - Uses `@fallow-cli/beacon/cloudflare` (`createCloudflareBeacon`), which reads Istanbul counters
 *   from `globalThis.__coverage__` and sends incremental deltas inside `ctx.waitUntil`.
 * - Coverage turns on only when the deploy sets an ingest key (`fallow_pub_k1_` or
 *   `fallow_srv_k1_`, bound as a Worker secret via `Config.Redacted`) and a full 40-hex commit
 *   SHA (`FALLOW_COMMIT_SHA`). Local development, test lanes and preview stages have no key.
 * - Durable Objects, Workflows, Queue consumers, runners and the Website Worker run in separate
 *   isolates or containers. Functions outside the HTTP-only directories of `apps/api/src/` that
 *   did not run go out as `untracked` instead of `never_called`, while functions that did run go
 *   out as `called`.
 */
import type { CoveragePayload } from "@fallow-cli/beacon";
import {
  createCloudflareBeacon,
  type CloudflareBeacon,
  type CloudflareBeaconConfig,
} from "@fallow-cli/beacon/cloudflare";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";

/** The project of this repository in Fallow Cloud. */
export const FALLOW_PROJECT_ID = "BartWaardenburg/isagentready.com";

const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const PUBLISHABLE_INGEST_KEY_PREFIX = "fallow_pub_k1_";
const SERVER_INGEST_KEY_PREFIX = "fallow_srv_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/**
 * Modules under `apps/api/src/` that execute only inside the main Worker `fetch` isolate.
 * Every other file in the bundle can execute in a Durable Object, Workflow, Queue consumer,
 * runner container, or Website Worker, so unhit functions there report `untracked`.
 */
const FETCH_ONLY_PREFIXES: ReadonlyArray<string> = [
  "apps/api/src/http/",
  "apps/api/src/a2a/",
  "apps/api/src/badge/",
  "apps/api/src/discovery/",
  "apps/api/src/favicon/",
  "apps/api/src/mcp/",
  "apps/api/src/monitoringWeb/",
  "apps/api/src/pages/",
  "apps/api/src/scanPage/",
];

/**
 * Files inside `FETCH_ONLY_PREFIXES` that either run in other isolates (Queues, Durable Objects,
 * Workflows) or hold test-lane-only routes that production cannot register. Unhit functions in
 * these files report `untracked` instead of `never_called`.
 */
const NON_FETCH_ONLY_FILES: ReadonlySet<string> = new Set([
  "apps/api/src/http/frame/capped.ts",
  "apps/api/src/http/frame/inspect.ts",
  "apps/api/src/http/frame/problem.ts",
  "apps/api/src/favicon/faviconCache.ts",
  "apps/api/src/favicon/faviconFetch.ts",
  "apps/api/src/scanPage/services.ts",
  "apps/api/src/scanPage/testSeed.ts",
  "apps/api/src/monitoringWeb/testHooks.ts",
]);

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

const fetchOnlyPathCache = new Map<string, boolean>();

const isFetchOnlyPath = (filePath: string): boolean => {
  const cached = fetchOnlyPathCache.get(filePath);
  if (cached !== undefined) {
    return cached;
  }
  const fetchOnly =
    !NON_FETCH_ONLY_FILES.has(filePath) &&
    Arr.some(FETCH_ONLY_PREFIXES, (prefix) => Str.startsWith(prefix)(filePath));
  fetchOnlyPathCache.set(filePath, fetchOnly);
  return fetchOnly;
};

/**
 * Marks unhit functions outside the fetch-only API directories as `untracked` so shared
 * packages, Durable Objects, Workflows and Queue consumers do not produce false cold candidates.
 */
const untrackNonFetchCode = (payload: CoveragePayload): CoveragePayload => ({
  ...payload,
  functions: Arr.map(payload.functions, (entry) =>
    entry.hitCount === 0 && !isFetchOnlyPath(entry.filePath)
      ? { ...entry, trackingState: "untracked" }
      : entry,
  ),
});

/** Registers a background flush promise with workerd's `ctx.waitUntil`. */
type ScheduleBackground = (promise: Promise<unknown>) => void;

/** Isolate-scoped API Worker coverage controls. All methods are no-ops without settings. */
type ApiCoverage = {
  readonly recordRequest: (schedule: ScheduleBackground) => void;
  readonly flush: (schedule: ScheduleBackground) => void;
  readonly stop: () => void;
};

/** Optional overrides for tests. */
type ApiCoverageOptions = Pick<
  CloudflareBeaconConfig,
  "minFlushIntervalMs" | "flushTimeoutMs" | "sampleRate"
>;

const NOOP_COVERAGE: ApiCoverage = {
  recordRequest: () => {},
  flush: () => {},
  stop: () => {},
};

/** Creates the isolate-scoped Cloudflare coverage beacon for `api-worker`, or a no-op without settings. */
export const makeApiCoverage = (
  settings: ApiCoverageSettings | null,
  options?: ApiCoverageOptions,
): ApiCoverage => {
  if (settings === null) {
    return NOOP_COVERAGE;
  }
  const beacon: CloudflareBeacon = createCloudflareBeacon({
    apiKey: settings.ingestKey,
    projectId: settings.projectId,
    endpoint: settings.endpoint,
    commitSha: settings.commitSha,
    coverageOrigin: "production",
    runtimeSurface: "api-worker",
    minFlushIntervalMs: options?.minFlushIntervalMs ?? 15_000,
    flushTimeoutMs: options?.flushTimeoutMs ?? 5_000,
    ...(options?.sampleRate === undefined ? {} : { sampleRate: options.sampleRate }),
    beforeSend: untrackNonFetchCode,
    onRuntimeMismatch: (detail) => {
      Effect.runSync(
        Effect.logError(`Fallow Cloud coverage is off in api-worker: ${detail.reason}`),
      );
    },
  });
  return {
    recordRequest: (schedule) => {
      beacon.recordRequest({ waitUntil: schedule });
    },
    flush: (schedule) => {
      void beacon.flush({ waitUntil: schedule });
    },
    stop: () => {
      beacon.stop();
    },
  };
};
