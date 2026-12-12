/**
 * Runtime coverage of the API Worker for Fallow Cloud.
 *
 * - Reads Istanbul counters from `globalThis.__coverage__` and sends incremental deltas inside
 *   `ctx.waitUntil` at most once per isolate in each flush interval (default 30 seconds).
 * - Commits the last acknowledged counter snapshot only after a 2xx response. On HTTP 429,
 *   the isolate keeps the unsent delta, honors `Retry-After` (or exponential backoff when the
 *   header is absent), and merges all subsequent hits into the next send.
 * - Coverage turns on only when the deploy sets an ingest key (`fallow_pub_k1_` or
 *   `fallow_srv_k1_`, bound as a Worker secret via `Config.Redacted`) and a full 40-hex commit
 *   SHA (`FALLOW_COMMIT_SHA`). Local development, test lanes and preview stages have no key.
 * - Durable Objects, Workflows, Queue consumers, runners and the Website Worker run in separate
 *   isolates or containers. Functions outside the HTTP-only directories of `apps/api/src/` that
 *   did not run go out as `untracked` instead of `never_called`, while functions that did run go
 *   out as `called`.
 */
import type { CoveragePayload, FunctionCoverage } from "@fallow-cli/beacon";
import type { CloudflareBeaconConfig } from "@fallow-cli/beacon/cloudflare";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Rec from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The project of this repository in Fallow Cloud. */
export const FALLOW_PROJECT_ID = "isagentready/isagentready";

const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const PUBLISHABLE_INGEST_KEY_PREFIX = "fallow_pub_k1_";
const SERVER_INGEST_KEY_PREFIX = "fallow_srv_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

const BEACON_VERSION = "0.12.0";
const PAYLOAD_SCHEMA_VERSION = 1;
const DEFAULT_MIN_FLUSH_INTERVAL_MS = 30_000;
const DEFAULT_FLUSH_TIMEOUT_MS = 5_000;
const GZIP_MIN_BODY_LENGTH = 1_024;
const BASE_BACKOFF_MS = 3_000;
const MAX_BACKOFF_MS = 5 * 60 * 1_000;
const MAX_RETRY_AFTER_MS = 30 * 60 * 1_000;
const BUDGET_RESUME_SKEW_MS = 60_000;
const INACTIVE_ENTITLEMENT_RECHECK_MS = 5 * 60 * 1_000;
const MAX_BUDGET_PAUSE_MS = 35 * 24 * 60 * 60 * 1_000;
const MAX_FILE_PATH_LENGTH = 1_024;
const MAX_FUNCTION_NAME_LENGTH = 512;
const ELLIPSIS = "...";
const RETRY_AFTER_SECONDS = /^\d+(?:\.\d+)?$/;
const NEGATIVE_NUMBER = /^-\d/;
const DEFAULT_DENY_PATHS: ReadonlyArray<RegExp> = [/node_modules/, /\.test\./];

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const sendLayer = Layer.merge(FetchHttpClient.layer, SecureRandom.layerWebCrypto);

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

type RecordObject = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is RecordObject =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

const readNumber = (record: RecordObject, key: string): number | null => {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

const readPoint = (range: unknown, edge: "start" | "end"): RecordObject | null => {
  if (!isRecord(range)) {
    return null;
  }
  const point = range[edge];
  return isRecord(point) ? point : null;
};

const readPointNumber = (point: RecordObject | null, key: string): number | null =>
  point === null ? null : readNumber(point, key);

const firstNumber = (...values: ReadonlyArray<number | null>): number | null => {
  for (const value of values) {
    if (value !== null) {
      return value;
    }
  }
  return null;
};

const truncateTo = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }
  if (maxLength <= ELLIPSIS.length) {
    return Str.slice(0, maxLength)(value);
  }
  return Str.slice(0, maxLength - ELLIPSIS.length)(value) + ELLIPSIS;
};

const normalizeIstanbulFilePath = (filePath: string): string =>
  Option.match(Str.indexOf("?")(filePath), {
    onNone: () => filePath,
    onSome: (queryIndex) => {
      const params = new URLSearchParams(Str.slice(queryIndex + 1)(filePath));
      return params.has("tsr-split") || params.has("tsr-shared")
        ? Str.slice(0, queryIndex)(filePath)
        : filePath;
    },
  });

type SnapshotEntry = {
  readonly filePath: string;
  readonly functionName: string;
  readonly lineNumber: number | null;
  readonly columnNumber: number | null;
  readonly endLine: number | null;
  readonly endColumn: number | null;
  readonly hitCount: number;
};

const snapshotKey = (entry: SnapshotEntry): string =>
  `${entry.filePath}::${entry.functionName}::${entry.lineNumber ?? "?"}::${entry.columnNumber ?? "?"}`;

const isIstanbulMap = (value: unknown): value is RecordObject => {
  if (!isRecord(value)) {
    return false;
  }
  return Arr.some(
    Rec.values(value),
    (fileCoverage) => isRecord(fileCoverage) && "fnMap" in fileCoverage && "f" in fileCoverage,
  );
};

const readDeclarationSpan = (
  meta: RecordObject,
): {
  readonly lineNumber: number | null;
  readonly columnNumber: number | null;
  readonly endLine: number | null;
  readonly endColumn: number | null;
} => {
  const declStart = readPoint(meta["decl"], "start");
  const declEnd = readPoint(meta["decl"], "end");
  const locStart = readPoint(meta["loc"], "start");
  const locEnd = readPoint(meta["loc"], "end");
  return {
    lineNumber: firstNumber(
      readPointNumber(declStart, "line"),
      readPointNumber(locStart, "line"),
      readNumber(meta, "line"),
    ),
    columnNumber: firstNumber(
      readPointNumber(declStart, "column"),
      readPointNumber(locStart, "column"),
    ),
    endLine: firstNumber(readPointNumber(locEnd, "line"), readPointNumber(declEnd, "line")),
    endColumn: firstNumber(readPointNumber(locEnd, "column"), readPointNumber(declEnd, "column")),
  };
};

const toSnapshotEntry = (filePath: string, meta: RecordObject, hitCount: number): SnapshotEntry => {
  const span = readDeclarationSpan(meta);
  const rawName =
    typeof meta["name"] === "string" && meta["name"].length > 0
      ? meta["name"]
      : `(anonymous@${filePath}:${span.lineNumber ?? "?"})`;
  return {
    filePath: truncateTo(filePath, MAX_FILE_PATH_LENGTH),
    functionName: truncateTo(rawName, MAX_FUNCTION_NAME_LENGTH),
    ...span,
    hitCount,
  };
};

const extractFileEntries = (
  filePath: string,
  rawFileCoverage: unknown,
): ReadonlyArray<SnapshotEntry> => {
  if (!isRecord(rawFileCoverage) || !isRecord(rawFileCoverage["fnMap"])) {
    return [];
  }
  const hits = isRecord(rawFileCoverage["f"]) ? rawFileCoverage["f"] : {};
  const entries: Array<SnapshotEntry> = [];
  for (const [fnId, meta] of Rec.toEntries(rawFileCoverage["fnMap"])) {
    if (isRecord(meta)) {
      entries.push(toSnapshotEntry(filePath, meta, readNumber(hits, fnId) ?? 0));
    }
  }
  return entries;
};

const extractIstanbulEntries = (coverageMap: RecordObject): ReadonlyArray<SnapshotEntry> =>
  Arr.flatMap(Rec.toEntries(coverageMap), ([rawFilePath, rawFileCoverage]) => {
    const filePath = normalizeIstanbulFilePath(rawFilePath);
    return Arr.some(DEFAULT_DENY_PATHS, (pattern) => pattern.test(filePath))
      ? []
      : extractFileEntries(filePath, rawFileCoverage);
  });

const toFunctionCoverage = (
  entry: SnapshotEntry,
  hitCount: number,
  trackingState: "called" | "never_called",
): FunctionCoverage => ({
  filePath: entry.filePath,
  functionName: entry.functionName,
  lineNumber: entry.lineNumber,
  ...(entry.columnNumber === null ? {} : { columnNumber: entry.columnNumber }),
  ...(entry.endLine === null ? {} : { endLine: entry.endLine }),
  ...(entry.endColumn === null ? {} : { endColumn: entry.endColumn }),
  hitCount,
  trackingState,
});

type DeltaSnapshot = {
  readonly snapshot: Map<string, number>;
  readonly pendingZeros: ReadonlyArray<string>;
  readonly functions: Array<FunctionCoverage>;
};

const diffIstanbul = (
  acknowledgedHits: ReadonlyMap<string, number>,
  acknowledgedZeros: ReadonlySet<string>,
  entries: ReadonlyArray<SnapshotEntry>,
): DeltaSnapshot => {
  const snapshot = new Map<string, number>();
  const pendingZeros: Array<string> = [];
  const seenZeros = new Set<string>();
  const functions: Array<FunctionCoverage> = [];
  for (const entry of entries) {
    const key = snapshotKey(entry);
    const previousHits = acknowledgedHits.get(key) ?? 0;
    snapshot.set(key, entry.hitCount);
    const diff = entry.hitCount - previousHits;
    if (diff > 0) {
      functions.push(toFunctionCoverage(entry, diff, "called"));
      continue;
    }
    if (
      entry.hitCount === 0 &&
      previousHits === 0 &&
      !acknowledgedZeros.has(key) &&
      !seenZeros.has(key)
    ) {
      seenZeros.add(key);
      pendingZeros.push(key);
      functions.push(toFunctionCoverage(entry, 0, "never_called"));
    }
  }
  return { snapshot, pendingZeros, functions };
};

const parseRetryAfterMs = (header: string | undefined, nowMs: number): number | null => {
  if (header === undefined) {
    return null;
  }
  const trimmed = Str.trim(header);
  if (trimmed === "") {
    return null;
  }
  if (RETRY_AFTER_SECONDS.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds)
      ? Math.min(Math.round(seconds * 1_000), MAX_RETRY_AFTER_MS)
      : null;
  }
  if (NEGATIVE_NUMBER.test(trimmed)) {
    return null;
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isFinite(parsedDate)) {
    return null;
  }
  return Math.min(Math.max(0, parsedDate - nowMs), MAX_RETRY_AFTER_MS);
};

const parseIntHeader = (
  response: HttpClientResponse.HttpClientResponse,
  name: string,
): number | null => {
  const header = response.headers[name];
  if (header === undefined) {
    return null;
  }
  const parsed = Number.parseInt(header, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const parsePositiveIntHeader = (
  response: HttpClientResponse.HttpClientResponse,
  name: string,
): number | null => {
  const parsed = parseIntHeader(response, name);
  return parsed !== null && parsed > 0 ? parsed : null;
};

const hasZeroRuntimeAllowance = (response: HttpClientResponse.HttpClientResponse): boolean =>
  parseIntHeader(response, "x-ingest-budget-limit") === 0 &&
  parseIntHeader(response, "x-ingest-budget-payload-limit") === 0;

const backoffMs = (attempt: number): number => {
  const base = Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS);
  const jitter = Effect.runSync(Random.next) * base * 0.5;
  return Math.min(Math.round(base + jitter), MAX_BACKOFF_MS);
};

const gzipBody = (plain: string): Effect.Effect<Uint8Array<ArrayBuffer> | null> => {
  if (typeof CompressionStream === "undefined" || plain.length < GZIP_MIN_BODY_LENGTH) {
    return Effect.succeed(null);
  }
  return Effect.tryPromise(() => {
    const stream = new Blob([plain]).stream().pipeThrough(new CompressionStream("gzip"));
    return new Response(stream).arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }).pipe(Effect.orElseSucceed(() => null));
};

const refusesGzip = (response: HttpClientResponse.HttpClientResponse): Effect.Effect<boolean> => {
  if (response.status === 415) {
    return Effect.succeed(true);
  }
  if (response.status !== 400) {
    return Effect.succeed(false);
  }
  return response.json.pipe(
    Effect.map((body) => !(isRecord(body) && body["code"] === "validation_error")),
    Effect.orElseSucceed(() => true),
  );
};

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

const currentNowMs = (): number => Effect.runSync(Clock.currentTimeMillis);

const isSampledIn = (sampleRate: number): boolean =>
  sampleRate >= 1 || (sampleRate > 0 && Effect.runSync(Random.next) < sampleRate);

/** Creates the isolate-scoped Cloudflare coverage beacon for `api-worker`, or a no-op without settings. */
export const makeApiCoverage = (
  settings: ApiCoverageSettings | null,
  options?: ApiCoverageOptions,
): ApiCoverage => {
  if (settings === null) {
    return NOOP_COVERAGE;
  }
  const configuredMinFlushIntervalMs = Math.max(
    0,
    options?.minFlushIntervalMs ?? DEFAULT_MIN_FLUSH_INTERVAL_MS,
  );
  const flushTimeoutMs = Math.max(1, options?.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS);
  const sampleRate = options?.sampleRate ?? 1;

  let stopped = false;
  let mismatchReported = false;
  let gzipRefused = false;
  let lastFlushAt: number | null = null;
  let serverMinFlushIntervalMs = 0;
  let retryAfterUntil = 0;
  let retryCount = 0;
  let inFlight: Promise<void> | null = null;
  let queuedFlush: Promise<void> | null = null;
  let activeFiber: Fiber.Fiber<void> | null = null;
  let acknowledgedHits = new Map<string, number>();
  const acknowledgedZeros = new Set<string>();

  const effectiveMinFlushIntervalMs = (): number =>
    Math.max(configuredMinFlushIntervalMs, serverMinFlushIntervalMs);

  const postBody = (
    body: string | Uint8Array<ArrayBuffer>,
  ): Effect.Effect<HttpClientResponse.HttpClientResponse | null, never, HttpClient.HttpClient> =>
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient;
      const base = HttpClientRequest.post(`${settings.endpoint}/v1/ingest`).pipe(
        HttpClientRequest.setHeaders({
          Authorization: `Bearer ${settings.ingestKey}`,
          "x-fallow-beacon-version": BEACON_VERSION,
        }),
      );
      const request =
        typeof body === "string"
          ? HttpClientRequest.bodyText(base, body, "application/json")
          : HttpClientRequest.bodyUint8Array(base, body, "application/json").pipe(
              HttpClientRequest.setHeader("Content-Encoding", "gzip"),
            );
      return yield* client.execute(request);
    }).pipe(Effect.orElseSucceed(() => null));

  const commitDelta = (delta: DeltaSnapshot): void => {
    acknowledgedHits = delta.snapshot;
    for (const key of delta.pendingZeros) {
      acknowledgedZeros.add(key);
    }
    retryCount = 0;
  };

  const applyBackoff = (nowMs: number): void => {
    retryAfterUntil = nowMs + backoffMs(retryCount);
    retryCount += 1;
  };

  const applyBudgetPause = (
    response: HttpClientResponse.HttpClientResponse,
    nowMs: number,
  ): void => {
    const resetAt = parsePositiveIntHeader(response, "x-ingest-budget-reset");
    if (resetAt === null) {
      stopped = true;
      return;
    }
    const resetResumeAt = resetAt * 1_000 + BUDGET_RESUME_SKEW_MS;
    const maxPause = hasZeroRuntimeAllowance(response)
      ? INACTIVE_ENTITLEMENT_RECHECK_MS
      : MAX_BUDGET_PAUSE_MS;
    retryAfterUntil = Math.max(retryAfterUntil, Math.min(resetResumeAt, nowMs + maxPause));
  };

  const applyRateLimit = (response: HttpClientResponse.HttpClientResponse, nowMs: number): void => {
    const retryAfterMs = parseRetryAfterMs(response.headers["retry-after"], nowMs);
    if (retryAfterMs !== null) {
      retryCount = 0;
      retryAfterUntil = nowMs + retryAfterMs;
      return;
    }
    applyBackoff(nowMs);
  };

  const applyErrorStatus = (
    response: HttpClientResponse.HttpClientResponse,
    delta: DeltaSnapshot,
    nowMs: number,
  ): void => {
    if (response.status === 401 || response.status === 403) {
      stopped = true;
      return;
    }
    if (response.status === 402) {
      applyBudgetPause(response, nowMs);
      return;
    }
    if (response.status === 429) {
      applyRateLimit(response, nowMs);
      return;
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      // Drop permanently rejected payloads (such as 413 oversized) so later deltas can send.
      commitDelta(delta);
      return;
    }
    applyBackoff(nowMs);
  };

  const applyResponse = (
    response: HttpClientResponse.HttpClientResponse | null,
    delta: DeltaSnapshot,
    nowMs: number,
  ): void => {
    if (response === null) {
      applyBackoff(nowMs);
      return;
    }
    const advertisedInterval = parsePositiveIntHeader(response, "x-ingest-min-flush-interval-ms");
    if (advertisedInterval !== null) {
      serverMinFlushIntervalMs = Math.max(serverMinFlushIntervalMs, advertisedInterval);
    }
    if (response.status >= 200 && response.status < 300) {
      commitDelta(delta);
      retryAfterUntil = 0;
      return;
    }
    applyErrorStatus(response, delta, nowMs);
  };

  const sendDelta = (delta: DeltaSnapshot, startedAtMs: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      const payloadId = yield* (yield* SecureRandom.SecureRandom).uuidV4();
      const payload = untrackNonFetchCode({
        payloadId,
        projectId: settings.projectId,
        environment: "production",
        runtimeSurface: "api-worker",
        commitSha: settings.commitSha,
        timestamp: DateTime.formatIso(DateTime.makeUnsafe(startedAtMs)),
        functions: delta.functions,
        coverageSource: "istanbul",
        coverageOrigin: "production",
      });
      const encoded = yield* encodeJson({ v: PAYLOAD_SCHEMA_VERSION, batch: [payload] }).pipe(
        Effect.option,
      );
      if (Option.isNone(encoded)) {
        return;
      }
      const plain = encoded.value;
      const compressed = gzipRefused ? null : yield* gzipBody(plain);
      const outcome = yield* Effect.gen(function* () {
        let response = yield* postBody(compressed ?? plain);
        if (compressed !== null && response !== null && (yield* refusesGzip(response))) {
          gzipRefused = true;
          response = yield* postBody(plain);
        }
        return response;
      }).pipe(Effect.timeoutOption(Duration.millis(flushTimeoutMs)));
      if (!stopped) {
        const responseNowMs = yield* Clock.currentTimeMillis;
        applyResponse(Option.getOrNull(outcome), delta, responseNowMs);
      }
    }).pipe(Effect.provide(sendLayer), Effect.ignore);

  const startFlush = (nowMs: number): Promise<void> | null => {
    const rawCoverage: unknown = Reflect.get(globalThis, "__coverage__");
    if (!isIstanbulMap(rawCoverage)) {
      if (!mismatchReported) {
        mismatchReported = true;
        Effect.runSync(
          Effect.logError("Fallow Cloud coverage is off in api-worker: no-v8-and-no-istanbul"),
        );
      }
      return null;
    }
    const delta = diffIstanbul(
      acknowledgedHits,
      acknowledgedZeros,
      extractIstanbulEntries(rawCoverage),
    );
    if (delta.functions.length === 0) {
      return null;
    }
    lastFlushAt = nowMs;
    const fiber = Effect.runFork(sendDelta(delta, nowMs));
    activeFiber = fiber;
    const run = Effect.runPromise(Fiber.await(fiber)).then(() => {
      if (activeFiber === fiber) {
        activeFiber = null;
      }
      if (inFlight === run) {
        inFlight = null;
      }
    });
    inFlight = run;
    return run;
  };

  const queueFollowUpFlush = (current: Promise<void>): Promise<void> => {
    if (queuedFlush !== null) {
      return queuedFlush;
    }
    const chained = current.then(() => {
      if (queuedFlush === chained) {
        queuedFlush = null;
      }
      if (stopped) {
        return;
      }
      const nextNowMs = currentNowMs();
      if (nextNowMs < retryAfterUntil) {
        return;
      }
      return startFlush(nextNowMs) ?? undefined;
    });
    queuedFlush = chained;
    return chained;
  };

  return {
    recordRequest: (schedule) => {
      if (stopped || inFlight !== null) {
        return;
      }
      if (!isSampledIn(sampleRate)) {
        return;
      }
      const nowMs = currentNowMs();
      if (nowMs < retryAfterUntil) {
        return;
      }
      if (lastFlushAt !== null && nowMs - lastFlushAt < effectiveMinFlushIntervalMs()) {
        return;
      }
      const run = startFlush(nowMs);
      if (run !== null) {
        schedule(run);
      }
    },
    flush: (schedule) => {
      if (stopped) {
        return;
      }
      const nowMs = currentNowMs();
      if (nowMs < retryAfterUntil) {
        return;
      }
      if (inFlight !== null) {
        schedule(queueFollowUpFlush(inFlight));
        return;
      }
      const run = startFlush(nowMs);
      if (run !== null) {
        schedule(run);
      }
    },
    stop: () => {
      stopped = true;
      const fiber = activeFiber;
      activeFiber = null;
      inFlight = null;
      queuedFlush = null;
      if (fiber !== null) {
        Effect.runFork(Fiber.interrupt(fiber));
      }
    },
  };
};
