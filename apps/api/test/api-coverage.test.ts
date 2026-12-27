import { afterEach, describe, expect, it } from "@effect/vitest";
import type { CloudflareRelayNamespace } from "@fallow-cli/beacon/cloudflare";
import { FallowCoverageRelay } from "@fallow-cli/beacon/cloudflare-relay";
import * as Arr from "effect/Array";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { gunzipSync } from "node:zlib";
import { vi } from "vite-plus/test";
import {
  apiCoverageBeacon,
  apiCoverageConfig,
  apiCoverageSettings,
  apiRouteUsage,
  captureApiRequestError,
  FALLOW_PROJECT_ID,
  gatedCoverageRelay,
  hasValidCoverageEnv,
  normalizeApiRoutePattern,
  sanitizeApiErrorGroup,
} from "../src/config/apiCoverage.ts";
import { workerCoverageBuild } from "../src/config/workerCoverage.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
/** Test values with the prefixes of ingest keys. They are not keys of Fallow Cloud. */
const TEST_PUB_KEY = "fallow_pub_k1_api-test-value";
const TEST_SRV_KEY = "fallow_srv_k1_api-test-value";
const ENDPOINT = "http://fallow.test";

/** The repository root as `workerCoverage.ts` computes it. */
const REPO_ROOT = decodeURIComponent(new URL("../../..", import.meta.url).pathname);
const SOURCE = "export const counted = () => 1;\n";

/** The output of the coverage plugin of `build` for one API Worker source file. */
const transformWith = (
  build: ReturnType<typeof workerCoverageBuild>,
  path = "apps/api/src/sample.ts",
) =>
  Effect.suspend(() => {
    const [plugin] = build.build.input.plugins ?? [];
    return plugin === undefined
      ? Effect.succeed(null)
      : Effect.promise(() => plugin.transform.handler(SOURCE, `${REPO_ROOT}${path}`));
  });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, "__coverage__");
  Reflect.deleteProperty(globalThis, "__fallow_wall_time__");
});

describe("workerCoverageBuild", () => {
  it("keeps oxc-coverage-instrument and the default externals out of the bundle", () => {
    const external = workerCoverageBuild({}).build.input.external;
    expect(external).toContain("oxc-coverage-instrument");
    expect(external).toContain("lightningcss");
    expect(external).toContain("fsevents");
  });

  it("adds no plugin without valid keys", () => {
    expect(workerCoverageBuild({}).build.input.plugins).toBeUndefined();
    expect(
      workerCoverageBuild({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA })
        .build.input.plugins,
    ).toBeUndefined();
  });

  it.effect("adds no counters without valid keys", () =>
    Effect.gen(function* () {
      expect(yield* transformWith(workerCoverageBuild({}))).toBeNull();
      expect(
        yield* transformWith(
          workerCoverageBuild({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA }),
        ),
      ).toBeNull();
      expect(
        yield* transformWith(workerCoverageBuild({ FALLOW_INGEST_KEY: TEST_PUB_KEY })),
      ).toBeNull();
    }),
  );

  it.effect("adds counters with root-relative paths for ingest keys with a full commit SHA", () =>
    Effect.gen(function* () {
      for (const key of [TEST_PUB_KEY, TEST_SRV_KEY]) {
        const result = yield* transformWith(
          workerCoverageBuild({ FALLOW_INGEST_KEY: key, FALLOW_COMMIT_SHA: SHA }),
        );
        expect(result?.code).toContain("apps/api/src/sample.ts");
        expect(result?.code).not.toContain(REPO_ROOT);
      }
    }),
  );

  it.effect("adds no counters to generated data modules", () =>
    Effect.gen(function* () {
      const build = workerCoverageBuild({
        FALLOW_INGEST_KEY: TEST_PUB_KEY,
        FALLOW_COMMIT_SHA: SHA,
      });
      const paths = [
        "packages/rendering/src/font-data.ts",
        "packages/i18n/src/paraglide/messages.js",
        "tools/deploy/src/main.ts",
      ];
      const results = yield* Effect.forEach(paths, (path) => transformWith(build, path));
      expect(results).toEqual([null, null, null]);
    }),
  );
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

type Push = { readonly url: string; readonly body: string };

/** A relay namespace that records each push and answers like the relay. */
const recordingRelay = (): {
  readonly relay: CloudflareRelayNamespace;
  readonly pushes: Push[];
} => {
  const pushes: Array<Push> = [];
  return {
    pushes,
    relay: {
      idFromName: (name) => name,
      get: () => ({
        fetch: (url, init) => {
          pushes.push({ url, body: init.body });
          return Promise.resolve({ status: 202 });
        },
      }),
    },
  };
};

/** Installs counters with one function for each file, as the plugin builds them. */
const installCounters = (hits: Readonly<Record<string, number>>): void => {
  Reflect.set(
    globalThis,
    "__coverage__",
    Rec.map(hits, (hitCount, path) => ({
      path,
      fnMap: {
        "0": {
          name: "counted",
          decl: { start: { line: 1, column: 13 }, end: { line: 1, column: 20 } },
          loc: { start: { line: 1, column: 23 }, end: { line: 1, column: 30 } },
          line: 1,
        },
      },
      f: { "0": hitCount },
      statementMap: {},
      s: {},
      branchMap: {},
      b: {},
    })),
  );
};

const settingsWith = (endpoint: string) =>
  apiCoverageSettings({
    ingestKey: TEST_SRV_KEY,
    commitSha: SHA,
    endpoint,
    projectId: FALLOW_PROJECT_ID,
  });

const onSettings = settingsWith(ENDPOINT);

/** Gives one beacon call the `waitUntil` of a request and waits for its work. */
const drive = (run: (context: { waitUntil: (promise: Promise<unknown>) => void }) => unknown) =>
  Effect.gen(function* () {
    const waits: Array<Promise<unknown>> = [];
    yield* Effect.promise(() =>
      Promise.resolve(run({ waitUntil: (promise) => waits.push(promise) })),
    );
    yield* Effect.forEach(waits, (wait) => Effect.promise(() => wait), { discard: true });
  });

/** The `file:state` pairs of the functions in each push. */
const trackingStates = (pushes: ReadonlyArray<Push>): ReadonlyArray<string> =>
  Arr.flatMap(pushes, (push) =>
    Arr.map(
      [...Str.matchAll(push.body, /"filePath":"([^"]+)"[^}]*?"trackingState":"([^"]+)"/g)],
      (match) => `${match[1] ?? ""}:${match[2] ?? ""}`,
    ),
  );

describe("apiCoverageBeacon", () => {
  it("is off without settings or without the relay binding", () => {
    expect(apiCoverageBeacon(null, recordingRelay().relay)).toBeNull();
    expect(apiCoverageBeacon(onSettings, null)).toBeNull();
  });

  it.live("pushes the counters to the relay and never to ingest directly", () =>
    Effect.gen(function* () {
      const direct: Array<string> = [];
      vi.stubGlobal("fetch", (input: string): Promise<Response> => {
        direct.push(input);
        return Promise.resolve(new Response(null, { status: 202 }));
      });
      installCounters({ "apps/api/src/sample.ts": 3 });
      const { relay, pushes } = recordingRelay();
      const beacon = apiCoverageBeacon(onSettings, relay);
      expect(beacon).not.toBeNull();
      yield* drive((context) => beacon?.flush(context));
      beacon?.stop();
      expect(direct).toEqual([]);
      expect(Arr.map(pushes, (push) => push.url)).toEqual(["https://fallow-coverage-relay/push"]);
      const body = pushes[0]?.body ?? "";
      expect(body).toContain("apps/api/src/sample.ts");
      expect(body).toContain('"runtimeSurface":"api-worker"');
      expect(body).toContain('"coverageOrigin":"production"');
      expect(body).toContain(SHA);
    }),
  );

  it.live("pushes to the default ingest endpoint when the deploy sets none", () =>
    Effect.gen(function* () {
      installCounters({ "apps/api/src/sample.ts": 1 });
      const { relay, pushes } = recordingRelay();
      const beacon = apiCoverageBeacon(settingsWith(""), relay);
      yield* drive((context) => beacon?.flush(context));
      beacon?.stop();
      expect(pushes.length).toBe(1);
      expect(pushes[0]?.body ?? "").toContain('"endpoint":"https://api.fallow.cloud"');
    }),
  );

  it.live("marks an unhit function as never called only in fetch-only API files", () =>
    Effect.gen(function* () {
      installCounters({
        "apps/api/src/http/handlers/sample.ts": 0,
        "apps/api/src/http/frame/capped.ts": 0,
        "apps/api/src/scanPage/testSeed.ts": 0,
        "apps/api/src/ScanCoordinator.ts": 0,
        "packages/db/src/Scanning.ts": 0,
      });
      const { relay, pushes } = recordingRelay();
      const beacon = apiCoverageBeacon(onSettings, relay);
      yield* drive((context) => beacon?.flush(context));
      beacon?.stop();
      expect([...trackingStates(pushes)].sort()).toEqual([
        "apps/api/src/ScanCoordinator.ts:untracked",
        "apps/api/src/http/frame/capped.ts:untracked",
        "apps/api/src/http/handlers/sample.ts:never_called",
        "apps/api/src/scanPage/testSeed.ts:untracked",
        "packages/db/src/Scanning.ts:untracked",
      ]);
    }),
  );

  it.live("pushes at most once in 30 seconds for the requests of one isolate", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(1_800_000_000_000);
      const { relay, pushes } = recordingRelay();
      const beacon = apiCoverageBeacon(onSettings, relay);
      installCounters({ "apps/api/src/sample.ts": 1 });
      yield* drive((context) => beacon?.recordRequest(context));
      installCounters({ "apps/api/src/sample.ts": 2 });
      vi.setSystemTime(1_800_000_020_000);
      yield* drive((context) => beacon?.recordRequest(context));
      expect(pushes.length).toBe(1);
      installCounters({ "apps/api/src/sample.ts": 3 });
      vi.setSystemTime(1_800_000_031_000);
      yield* drive((context) => beacon?.recordRequest(context));
      beacon?.stop();
      expect(pushes.length).toBe(2);
    }),
  );
});

/** A relay object on memory storage, as the Durable Object runs it. */
const memoryRelay = (): FallowCoverageRelay => {
  let alarmAt: number | null = null;
  return new FallowCoverageRelay({
    storage: {
      getAlarm: () => Promise.resolve(alarmAt),
      setAlarm: (at) => {
        alarmAt = at;
        return Promise.resolve();
      },
    },
  });
};

/** The relay as a Worker namespace for the beacon. */
const namespaceOf = (relay: {
  readonly fetch: (request: Request) => Promise<Response>;
}): CloudflareRelayNamespace => ({
  idFromName: (name) => name,
  get: () => ({ fetch: (url, init) => relay.fetch(new Request(url, init)) }),
});

describe("gatedCoverageRelay", () => {
  it.live("sends a stored batch only while the deploy has coverage settings", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(1_800_000_000_000);
      const sent: Array<string> = [];
      vi.stubGlobal("fetch", (input: string): Promise<Response> => {
        sent.push(String(input));
        return Promise.resolve(new Response(null, { status: 503 }));
      });
      installCounters({ "apps/api/src/sample.ts": 1 });
      const relay = memoryRelay();
      const on = gatedCoverageRelay(relay, onSettings);
      const beacon = apiCoverageBeacon(onSettings, namespaceOf(on));
      yield* drive((context) => beacon?.flush(context));
      beacon?.stop();
      yield* Effect.promise(() => on.alarm());
      expect(sent.length).toBe(1);

      // A later deploy has no coverage settings. The stored batch is due again, but nothing
      // goes out, and the relay takes no push.
      vi.setSystemTime(1_800_003_600_000);
      const off = gatedCoverageRelay(relay, null);
      yield* Effect.promise(() => off.alarm());
      expect(sent.length).toBe(1);
      const refused = yield* Effect.promise(() =>
        off.fetch(
          new Request("https://fallow-coverage-relay/push", { method: "POST", body: "{}" }),
        ),
      );
      expect(refused.status).toBe(410);

      // Without the gate, the relay sends the stored batch at this time.
      yield* Effect.promise(() => relay.alarm());
      expect(sent.length).toBe(2);
    }),
  );
});

describe("API Worker error capture, wall time, and route usage", () => {
  it("sanitizes free-text error messages while keeping the error type and normalized route", () => {
    const sanitized = sanitizeApiErrorGroup({
      fingerprint: "fp-api-1",
      type: "Error",
      message: "Token secret123 failed for user@example.com on https://target.example/?q=1",
      count: 1,
      firstSeenAt: "2026-12-27T18:00:00.000Z",
      lastSeenAt: "2026-12-27T18:00:00.000Z",
      handled: false,
      source: "framework",
      route: "POST /api/v1/scans",
      stack: [{ url: "apps/api/src/http/routes.ts", line: 42, column: 4 }],
    });
    expect(sanitized.message).toBe("Error");
    expect(sanitized.route).toBe("POST /api/v1/scans");
  });

  it.live("sends sanitized request errors to ingest when captureApiRequestError is called", () =>
    Effect.gen(function* () {
      const ingestRequests: Array<{ readonly url: string; readonly body: string }> = [];
      vi.stubGlobal("fetch", (input: string, init?: RequestInit): Promise<Response> => {
        const raw =
          typeof init?.body === "string"
            ? Buffer.from(init.body)
            : Buffer.from(init?.body instanceof Uint8Array ? init.body : []);
        const gzip = new Headers(init?.headers).get("content-encoding") === "gzip";
        const body = (gzip ? gunzipSync(raw) : raw).toString();
        ingestRequests.push({ url: String(input), body });
        return Promise.resolve(new Response(null, { status: 202 }));
      });
      installCounters({ "apps/api/src/sample.ts": 1 });
      const { relay } = recordingRelay();
      const beacon = apiCoverageBeacon(onSettings, relay);
      expect(beacon).not.toBeNull();
      captureApiRequestError(
        new TypeError("Leaked email@example.com on https://private.example/secret"),
        "GET",
        "/api/v1/scans/019abc123",
      );
      yield* drive((context) => beacon?.flush(context));
      beacon?.stop();
      expect(ingestRequests.length).toBeGreaterThan(0);
      const body = ingestRequests[0]?.body ?? "";
      expect(body).toContain('"type":"TypeError"');
      expect(body).toContain('"message":"TypeError"');
      expect(body).toContain('"route":"GET /api/v1/scans/:id"');
      expect(body).not.toContain("email@example.com");
      expect(body).not.toContain("private.example");
      expect(body).not.toContain("019abc123");
    }),
  );

  it("normalizes known API routes without leaking domains, scan IDs, or tokens and drops unknown paths", () => {
    expect(normalizeApiRoutePattern("/api/v1/scans")).toBe("/api/v1/scans");
    expect(normalizeApiRoutePattern("/api/v1/scans/019abcdef")).toBe("/api/v1/scans/:id");
    expect(normalizeApiRoutePattern("/api/v1/scans/019abcdef/progress")).toBe(
      "/api/v1/scans/:id/progress",
    );
    expect(normalizeApiRoutePattern("/api/v1/sites/private.example.com")).toBe(
      "/api/v1/sites/:domain",
    );
    expect(normalizeApiRoutePattern("/badge/private.example.com.svg")).toBe("/badge/:domain");
    expect(normalizeApiRoutePattern("/mcp")).toBe("/mcp");
    expect(normalizeApiRoutePattern("/health/detailed")).toBe("/health/detailed");
    expect(normalizeApiRoutePattern("/.well-known/agent-card.json")).toBe(
      "/.well-known/agent-card.json",
    );
    expect(normalizeApiRoutePattern("/api/v1/unknown-random-probe/secret.com")).toBeNull();
    expect(normalizeApiRoutePattern("/wp-login.php")).toBeNull();
  });

  it.live("tracks route counts and 5xx serverErrors and flushes on throttle without timers", () =>
    Effect.gen(function* () {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(1_800_000_000_000);
      const sent: Array<{ readonly url: string; readonly body: string }> = [];
      vi.stubGlobal("fetch", (input: string, init?: RequestInit): Promise<Response> => {
        const body = typeof init?.body === "string" ? init.body : "";
        sent.push({ url: String(input), body });
        return Promise.resolve(new Response(null, { status: 202 }));
      });
      const routes = apiRouteUsage(onSettings);
      expect(routes).not.toBeNull();
      yield* drive((context) => {
        routes?.record("GET", "/api/v1/scans/019abcdef", 200, context);
        routes?.record("GET", "/api/v1/scans/019xyz", 500, context);
        routes?.record("GET", "/wp-login.php", 404, context);
      });
      expect(sent.length).toBe(1);
      const firstBody = sent[0]?.body ?? "";
      expect(firstBody).toContain('"routeUsage"');
      expect(firstBody).toContain('"/api/v1/scans/:id"');
      expect(firstBody).toContain('"serverErrors":1');
      expect(firstBody).not.toContain("019abcdef");
      expect(firstBody).not.toContain("wp-login.php");

      // Within 30s throttle window, no second flush is scheduled yet.
      vi.setSystemTime(1_800_000_010_000);
      yield* drive((context) => {
        routes?.record("POST", "/api/v1/scans", 202, context);
      });
      expect(sent.length).toBe(1);

      // After 30s, the next request flushes the buffered route counts.
      vi.setSystemTime(1_800_000_031_000);
      yield* drive((context) => {
        routes?.record("POST", "/api/v1/scans", 202, context);
      });
      expect(sent.length).toBe(2);
      routes?.stop();
    }),
  );
});
