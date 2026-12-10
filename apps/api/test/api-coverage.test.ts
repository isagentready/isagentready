import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { istanbulPlugin } from "@isagentready/coverage-instrument";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { gunzipSync } from "node:zlib";
import { vi } from "vite-plus/test";
import { workerCoverageBuild } from "../src/config/workerCoverage.ts";
import {
  apiCoverageConfig,
  apiCoverageSettings,
  FALLOW_PROJECT_ID,
  hasValidCoverageEnv,
  makeApiCoverage,
} from "../src/fallowCloud/apiCoverage.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
/** Test values with the prefixes of ingest keys. They are not keys of Fallow Cloud. */
const TEST_PUB_KEY = "fallow_pub_k1_api-test-value";
const TEST_SRV_KEY = "fallow_srv_k1_api-test-value";
const ENDPOINT = "http://fallow.test";

type Sent = { readonly url: string; readonly body: string };

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const bodyBytes = (body: RequestInit["body"]): Buffer =>
  typeof body === "string"
    ? Buffer.from(body)
    : Buffer.from(body instanceof Uint8Array ? body : []);

const recordFetch = (): Array<Sent> => {
  const sent: Array<Sent> = [];
  vi.stubGlobal("fetch", (input: string, init: RequestInit): Promise<Response> => {
    const bytes = bodyBytes(init.body);
    const gzip = new Headers(init.headers).get("content-encoding") === "gzip";
    sent.push({ url: input, body: (gzip ? gunzipSync(bytes) : bytes).toString() });
    return Promise.resolve(new Response(null, { status: 202 }));
  });
  return sent;
};

let loads = 0;

const loadModuleAt = (path: string) =>
  Effect.gen(function* () {
    const result = yield* Effect.promise(() =>
      istanbulPlugin("/repo").transform.handler(
        "export const counted = () => 1;\nexport const unused = () => 2;\n",
        `/repo/${path}`,
      ),
    );
    loads += 1;
    const source = `${result?.code ?? ""}\n// load ${loads}`;
    const module: unknown = yield* Effect.promise(
      () => import(`data:text/javascript,${encodeURIComponent(source)}`),
    );
    const counted: unknown =
      typeof module === "object" ? Reflect.get(module ?? {}, "counted") : null;
    return (): void => {
      if (typeof counted === "function") {
        counted();
      }
    };
  });

type Observation = {
  readonly filePath: string;
  readonly functionName: string;
  readonly hitCount: number;
  readonly trackingState: string;
};

const isObservation = (value: unknown): value is Observation =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "filePath") === "string" &&
  typeof Reflect.get(value, "functionName") === "string" &&
  typeof Reflect.get(value, "hitCount") === "number" &&
  typeof Reflect.get(value, "trackingState") === "string";

const observationsIn = (value: unknown): ReadonlyArray<Observation> =>
  isObservation(value)
    ? [value]
    : typeof value === "object" && value !== null
      ? Arr.flatMap(Reflect.ownKeys(value), (key) => observationsIn(Reflect.get(value, key)))
      : [];

const observed = (sent: ReadonlyArray<Sent>) =>
  Effect.forEach(sent, (request) => decodeJson(request.body)).pipe(
    Effect.map((bodies) =>
      Arr.map(
        Arr.flatMap(bodies, observationsIn),
        (entry) =>
          `${entry.filePath}:${entry.functionName}:${entry.trackingState}:${entry.hitCount}`,
      ),
    ),
  );

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__coverage__");
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, "__coverage__");
});

describe("workerCoverageBuild", () => {
  it("keeps oxc-coverage-instrument external and adds no plugin without valid keys", () => {
    const off = workerCoverageBuild({});
    expect(off.build.input.external).toContain("oxc-coverage-instrument");
    expect(off.build.input.external).toContain("lightningcss");
    expect(off.build.input.external).toContain("fsevents");
    expect(off.build.input.plugins).toBeUndefined();

    expect(
      workerCoverageBuild({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA })
        .build.input.plugins,
    ).toBeUndefined();
    expect(
      workerCoverageBuild({ FALLOW_INGEST_KEY: "fallow_read_k1_read", FALLOW_COMMIT_SHA: SHA })
        .build.input.plugins,
    ).toBeUndefined();
  });

  it("adds istanbulPlugin for publishable and server-ingest keys with a full commit SHA", () => {
    for (const key of [TEST_PUB_KEY, TEST_SRV_KEY]) {
      const props = workerCoverageBuild({ FALLOW_INGEST_KEY: key, FALLOW_COMMIT_SHA: SHA });
      expect(Arr.map(props.build.input.plugins ?? [], (plugin) => plugin.name)).toEqual([
        "isagentready:istanbul",
      ]);
      expect(props.build.input.external).toContain("oxc-coverage-instrument");
    }
  });
});

describe("apiCoverageConfig", () => {
  const resolveConfig = (env: Record<string, string>) =>
    Effect.runSync(
      Effect.provideService(
        apiCoverageConfig,
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown(env),
      ),
    );

  it("is off without a key, with a full or read key, or without a 40-hex commit SHA", () => {
    expect(resolveConfig({})).toBeNull();
    expect(resolveConfig({ FALLOW_COMMIT_SHA: SHA })).toBeNull();
    expect(
      resolveConfig({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA }),
    ).toBeNull();
    expect(
      resolveConfig({ FALLOW_INGEST_KEY: "fallow_read_k1_read", FALLOW_COMMIT_SHA: SHA }),
    ).toBeNull();
    expect(
      resolveConfig({ FALLOW_INGEST_KEY: TEST_PUB_KEY, FALLOW_COMMIT_SHA: "abc123" }),
    ).toBeNull();
  });

  it("rejects invalid, full, or incomplete credentials in hasValidCoverageEnv before Config binds them", () => {
    expect(hasValidCoverageEnv({})).toBe(false);
    expect(hasValidCoverageEnv({ FALLOW_INGEST_KEY: "fallow_live_k1_full" })).toBe(false);
    expect(
      hasValidCoverageEnv({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA }),
    ).toBe(false);
    expect(
      hasValidCoverageEnv({ FALLOW_INGEST_KEY: "fallow_read_k1_read", FALLOW_COMMIT_SHA: SHA }),
    ).toBe(false);
    expect(hasValidCoverageEnv({ FALLOW_INGEST_KEY: TEST_PUB_KEY })).toBe(false);
    expect(
      hasValidCoverageEnv({ FALLOW_INGEST_KEY: TEST_PUB_KEY, FALLOW_COMMIT_SHA: "abc123" }),
    ).toBe(false);
    expect(hasValidCoverageEnv({ FALLOW_INGEST_KEY: TEST_PUB_KEY, FALLOW_COMMIT_SHA: SHA })).toBe(
      true,
    );
    expect(hasValidCoverageEnv({ FALLOW_INGEST_KEY: TEST_SRV_KEY, FALLOW_COMMIT_SHA: SHA })).toBe(
      true,
    );
  });

  it("reads publishable and server-ingest keys with default or custom endpoint and project", () => {
    expect(resolveConfig({ FALLOW_INGEST_KEY: TEST_PUB_KEY, FALLOW_COMMIT_SHA: SHA })).toEqual({
      ingestKey: TEST_PUB_KEY,
      commitSha: SHA,
      endpoint: "https://api.fallow.cloud",
      projectId: FALLOW_PROJECT_ID,
    });
    expect(
      resolveConfig({
        FALLOW_INGEST_KEY: TEST_SRV_KEY,
        FALLOW_COMMIT_SHA: SHA,
        FALLOW_API_URL: ENDPOINT,
        FALLOW_PROJECT_ID: "fork/repo",
      }),
    ).toEqual({
      ingestKey: TEST_SRV_KEY,
      commitSha: SHA,
      endpoint: ENDPOINT,
      projectId: "fork/repo",
    });
  });
});

const onSettings = apiCoverageSettings({
  ingestKey: TEST_SRV_KEY,
  commitSha: SHA,
  endpoint: ENDPOINT,
  projectId: FALLOW_PROJECT_ID,
});

const awaitAll = (pending: ReadonlyArray<Promise<unknown>>) =>
  Effect.forEach(pending, (promise) => Effect.promise(() => promise), {
    concurrency: "unbounded",
  });

describe("makeApiCoverage", () => {
  it.live("is a no-op without settings even when global coverage counters exist", () =>
    Effect.gen(function* () {
      const sent = recordFetch();
      const counted = yield* loadModuleAt("apps/api/src/http/sample.ts");
      counted();
      const coverage = makeApiCoverage(null);
      const pending: Array<Promise<unknown>> = [];
      coverage.recordRequest((promise) => {
        pending.push(promise);
      });
      coverage.flush((promise) => {
        pending.push(promise);
      });
      yield* awaitAll(pending);
      expect(pending).toEqual([]);
      expect(sent).toEqual([]);
    }),
  );

  it.live(
    "flushes through waitUntil, marks fetch-only unhit as never_called and non-fetch unhit as untracked",
    () =>
      Effect.gen(function* () {
        const sent = recordFetch();
        const hitHttp = yield* loadModuleAt("apps/api/src/http/sampleRoute.ts");
        const hitCapped = yield* loadModuleAt("apps/api/src/http/frame/capped.ts");
        const hitTestSeed = yield* loadModuleAt("apps/api/src/scanPage/testSeed.ts");
        const hitTestHooks = yield* loadModuleAt("apps/api/src/monitoringWeb/testHooks.ts");
        const hitRenderRoutes = yield* loadModuleAt("apps/api/src/RenderRoutes.ts");
        const hitShared = yield* loadModuleAt("packages/db/src/sampleRepo.ts");
        const hitWorkflow = yield* loadModuleAt("apps/api/src/scans/sampleWorkflow.ts");
        hitHttp();
        hitRenderRoutes();
        hitShared();
        hitWorkflow();
        // Keep shared Queue/DO helpers and test-only routes at 0 hits to verify they stay untracked.
        expect(typeof hitCapped).toBe("function");
        expect(typeof hitTestSeed).toBe("function");
        expect(typeof hitTestHooks).toBe("function");

        const coverage = makeApiCoverage(onSettings, { minFlushIntervalMs: 60_000 });
        const pending: Array<Promise<unknown>> = [];
        coverage.recordRequest((promise) => {
          pending.push(promise);
        });
        expect(pending.length).toBe(1);
        yield* awaitAll(pending);

        // Second request within minFlushIntervalMs does not schedule another flush.
        const secondPending: Array<Promise<unknown>> = [];
        coverage.recordRequest((promise) => {
          secondPending.push(promise);
        });
        expect(secondPending).toEqual([]);

        expect(Arr.map(sent, (request) => request.url)).toEqual([`${ENDPOINT}/v1/ingest`]);
        expect(yield* observed(sent)).toEqual([
          "apps/api/src/http/sampleRoute.ts:counted:called:1",
          "apps/api/src/http/sampleRoute.ts:unused:never_called:0",
          "apps/api/src/http/frame/capped.ts:counted:untracked:0",
          "apps/api/src/http/frame/capped.ts:unused:untracked:0",
          "apps/api/src/scanPage/testSeed.ts:counted:untracked:0",
          "apps/api/src/scanPage/testSeed.ts:unused:untracked:0",
          "apps/api/src/monitoringWeb/testHooks.ts:counted:untracked:0",
          "apps/api/src/monitoringWeb/testHooks.ts:unused:untracked:0",
          "apps/api/src/RenderRoutes.ts:counted:called:1",
          "apps/api/src/RenderRoutes.ts:unused:untracked:0",
          "packages/db/src/sampleRepo.ts:counted:called:1",
          "packages/db/src/sampleRepo.ts:unused:untracked:0",
          "apps/api/src/scans/sampleWorkflow.ts:counted:called:1",
          "apps/api/src/scans/sampleWorkflow.ts:unused:untracked:0",
        ]);

        const body = sent[0]?.body ?? "";
        expect(body).toContain(SHA);
        expect(body).toContain(FALLOW_PROJECT_ID);
        expect(body).toContain('"runtimeSurface":"api-worker"');
        expect(body).toContain('"coverageOrigin":"production"');
        expect(body).not.toContain(TEST_SRV_KEY);
        expect(body).not.toContain("/repo/");
        expect(body).not.toMatch(/https?:\/\//);

        // Explicit flush (used by cron handlers) bypasses minFlushIntervalMs and sends deltas.
        hitHttp();
        const cronPending: Array<Promise<unknown>> = [];
        coverage.flush((promise) => {
          cronPending.push(promise);
        });
        expect(cronPending.length).toBe(1);
        yield* awaitAll(cronPending);
        expect(sent.length).toBe(2);
        expect(yield* observed([sent[1]!])).toEqual([
          "apps/api/src/http/sampleRoute.ts:counted:called:1",
        ]);
        coverage.stop();
      }),
  );

  it.live(
    "memoizes path classification across repeated flushes while keeping classifications identical",
    () =>
      Effect.gen(function* () {
        const sent = recordFetch();
        const fetchOnlyPath = "apps/api/src/mcp/memoizedTool.ts";
        const excludedPath = "apps/api/src/favicon/faviconCache.ts";
        const nonFetchPath = "apps/api/src/scans/memoizedWorkflow.ts";
        const trackedPaths = new Set([fetchOnlyPath, excludedPath, nonFetchPath]);

        const hitFetchOnly = yield* loadModuleAt(fetchOnlyPath);
        const hitExcluded = yield* loadModuleAt(excludedPath);
        const hitNonFetch = yield* loadModuleAt(nonFetchPath);
        expect(typeof hitFetchOnly).toBe("function");
        expect(typeof hitExcluded).toBe("function");
        expect(typeof hitNonFetch).toBe("function");

        const flushOnce = () =>
          Effect.gen(function* () {
            const coverage = makeApiCoverage(onSettings, { minFlushIntervalMs: 60_000 });
            const pending: Array<Promise<unknown>> = [];
            coverage.flush((promise) => {
              pending.push(promise);
            });
            yield* awaitAll(pending);
            coverage.stop();
          });

        const flushCountingPrefixChecks = () =>
          Effect.gen(function* () {
            const startsWithSpy = vi.spyOn(String.prototype, "startsWith");
            return yield* Effect.ensuring(
              flushOnce().pipe(
                Effect.map(() =>
                  Arr.filter(startsWithSpy.mock.contexts, (context) =>
                    trackedPaths.has(String(context)),
                  ),
                ),
              ),
              Effect.sync(() => {
                startsWithSpy.mockRestore();
              }),
            );
          });

        const firstChecks = yield* flushCountingPrefixChecks();
        expect(sent.length).toBe(1);
        expect(firstChecks.length).toBeGreaterThan(0);
        const firstFlush = yield* observed([sent[0]!]);
        expect(firstFlush).toEqual([
          `${fetchOnlyPath}:counted:never_called:0`,
          `${fetchOnlyPath}:unused:never_called:0`,
          `${excludedPath}:counted:untracked:0`,
          `${excludedPath}:unused:untracked:0`,
          `${nonFetchPath}:counted:untracked:0`,
          `${nonFetchPath}:unused:untracked:0`,
        ]);

        const secondChecks = yield* flushCountingPrefixChecks();
        expect(sent.length).toBe(2);
        const secondFlush = yield* observed([sent[1]!]);
        expect(secondFlush).toEqual(firstFlush);
        expect(secondChecks).toEqual([]);
      }),
  );
});
