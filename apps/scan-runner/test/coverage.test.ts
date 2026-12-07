import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { istanbulPlugin } from "@isagentready/coverage-instrument";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { gunzipSync } from "node:zlib";
import { vi } from "vite-plus/test";
import {
  coverageBeacon,
  coverageContainerSettings,
  coverageSettings,
  FALLOW_PROJECT_ID,
  runnerCoverage,
} from "../src/fallowCloud/runnerCoverage.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
/** A test value with the prefix of an ingest-only key. It is not a key of Fallow Cloud. */
const TEST_INGEST_KEY = "fallow_pub_k1_lane-test-value";
const ENDPOINT = "http://fallow.test";

type Sent = { readonly url: string; readonly body: string };

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** The bytes of a request body. The beacon sends a string or gzip bytes. */
const bodyBytes = (body: RequestInit["body"]): Buffer =>
  typeof body === "string"
    ? Buffer.from(body)
    : Buffer.from(body instanceof Uint8Array ? body : []);

/** Replaces `fetch` and records each request with its decoded body text. */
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

/** A `fetch` that never answers, as a Fallow Cloud that does not respond. */
const hangingFetch = (): Promise<Response> => Effect.runPromise(Effect.never);

let loads = 0;

/**
 * Loads a module with counters, so the global coverage object has one file with two functions.
 * Node keeps each module URL, so each load adds a comment that makes a new URL.
 */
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

const loadCountedModule = loadModuleAt("packages/sample/src/counted.ts");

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

/** Every function observation in a decoded request body. */
const observationsIn = (value: unknown): ReadonlyArray<Observation> =>
  isObservation(value)
    ? [value]
    : typeof value === "object" && value !== null
      ? Arr.flatMap(Reflect.ownKeys(value), (key) => observationsIn(Reflect.get(value, key)))
      : [];

/** The observations of all recorded requests, as `file:function:state:count`. */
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

describe("coverageSettings", () => {
  it("is off without a key, with a full key or without a full commit SHA", () => {
    expect(coverageSettings({})).toBeNull();
    expect(coverageSettings({ FALLOW_COMMIT_SHA: SHA })).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA }),
    ).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: "0123abc" }),
    ).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: "" }),
    ).toBeNull();
  });

  it("uses the default endpoint unless the environment gives one", () => {
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: SHA }),
    ).toEqual({
      ingestKey: TEST_INGEST_KEY,
      commitSha: SHA,
      endpoint: "https://api.fallow.cloud",
      projectId: FALLOW_PROJECT_ID,
    });
    expect(
      coverageSettings({
        FALLOW_INGEST_KEY: TEST_INGEST_KEY,
        FALLOW_COMMIT_SHA: SHA,
        FALLOW_API_URL: ENDPOINT,
        FALLOW_PROJECT_ID: "isagentready/isagentready",
      }),
    ).toEqual({
      ingestKey: TEST_INGEST_KEY,
      commitSha: SHA,
      endpoint: ENDPOINT,
      projectId: "isagentready/isagentready",
    });
  });
});

describe("coverageContainerSettings", () => {
  it("adds no environment and no plugin without a key", () => {
    const settings = coverageContainerSettings({ FALLOW_COMMIT_SHA: SHA });
    expect(settings.env).toBeUndefined();
    expect(settings.build).toBeUndefined();
    // The instrumenter stays out of the bundle and out of the image.
    expect(settings.external).toEqual(["oxc-coverage-instrument"]);
    expect(settings.autoInstallExternals).toBe(false);
  });

  it("adds the ingest key, the SHA and the plugin with a key, and never the full key", () => {
    const settings = coverageContainerSettings({
      FALLOW_INGEST_KEY: TEST_INGEST_KEY,
      FALLOW_COMMIT_SHA: SHA,
      FALLOW_API_KEY: "fallow_live_k1_full",
    });
    expect(settings.env).toEqual({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: SHA });
    expect(Arr.map(settings.build?.input.plugins ?? [], (plugin) => plugin.name)).toEqual([
      "isagentready:istanbul",
    ]);
    expect(
      coverageContainerSettings({
        FALLOW_INGEST_KEY: "fallow_pub_k1_x",
        FALLOW_COMMIT_SHA: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        FALLOW_PROJECT_ID: "fork/repo",
      }).env,
    ).toEqual({
      FALLOW_INGEST_KEY: "fallow_pub_k1_x",
      FALLOW_COMMIT_SHA: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      FALLOW_PROJECT_ID: "fork/repo",
    });
    expect(
      coverageContainerSettings({
        FALLOW_INGEST_KEY: TEST_INGEST_KEY,
        FALLOW_COMMIT_SHA: SHA,
        FALLOW_API_URL: ENDPOINT,
      }).env,
    ).toEqual({
      FALLOW_INGEST_KEY: TEST_INGEST_KEY,
      FALLOW_COMMIT_SHA: SHA,
      FALLOW_API_URL: ENDPOINT,
    });
  });
});

const onSettings = coverageSettings({
  FALLOW_INGEST_KEY: TEST_INGEST_KEY,
  FALLOW_COMMIT_SHA: SHA,
  FALLOW_API_URL: ENDPOINT,
});

describe("runnerCoverage", () => {
  it.live("has no beacon and sends nothing without a key, also when the bundle has counters", () =>
    Effect.gen(function* () {
      const sent = recordFetch();
      const counted = yield* loadCountedModule;
      counted();
      expect(coverageBeacon(coverageSettings({}), "scan-runner")).toBeNull();
      expect(
        coverageBeacon(
          coverageSettings({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA }),
          "scan-runner",
        ),
      ).toBeNull();
      const coverage = runnerCoverage(coverageSettings({}), "scan-runner");
      yield* coverage.start;
      counted();
      yield* coverage.flush;
      yield* Effect.sleep("50 millis");
      expect(sent).toEqual([]);
    }),
  );

  it.live("sends the function counts at a flush, with the SHA and no page data", () =>
    Effect.gen(function* () {
      const sent = recordFetch();
      const counted = yield* loadCountedModule;
      const coverage = runnerCoverage(onSettings, "scan-runner");
      // A flush before the start sends nothing: the runner starts the beacon at `ready`.
      yield* coverage.flush;
      expect(sent).toEqual([]);
      yield* coverage.start;
      counted();
      counted();
      yield* coverage.flush;
      expect(Arr.map(sent, (request) => request.url)).toEqual([`${ENDPOINT}/v1/ingest`]);
      const body = sent[0]?.body ?? "";
      // A shared file can hold code that runs only in a Worker, so a function there that did not
      // run is untracked, not never called.
      expect(yield* observed(sent)).toEqual([
        "packages/sample/src/counted.ts:counted:called:2",
        "packages/sample/src/counted.ts:unused:untracked:0",
      ]);
      expect(body).toContain(SHA);
      expect(body).toContain(FALLOW_PROJECT_ID);
      expect(body).toContain('"runtimeSurface":"scan-runner"');
      expect(body).toContain('"coverageOrigin":"production"');
      expect(body).toContain("packages/sample/src/counted.ts");
      expect(body).not.toContain(TEST_INGEST_KEY);
      expect(body).not.toContain("/repo/");
      expect(body).not.toMatch(/https?:\/\//);
    }),
  );

  it.live("reports a runner function that did not run as never called", () =>
    Effect.gen(function* () {
      const sent = recordFetch();
      const counted = yield* loadModuleAt("apps/scan-runner/src/sample.ts");
      const coverage = runnerCoverage(onSettings, "scan-runner");
      yield* coverage.start;
      counted();
      yield* coverage.flush;
      expect(yield* observed(sent)).toEqual([
        "apps/scan-runner/src/sample.ts:counted:called:1",
        "apps/scan-runner/src/sample.ts:unused:never_called:0",
      ]);
    }),
  );

  it.live("sends the calls of the outbound runner without a flush, after the start", () =>
    Effect.gen(function* () {
      const sent = recordFetch();
      const counted = yield* loadCountedModule;
      const coverage = runnerCoverage(onSettings, "outbound-runner", 300);
      yield* coverage.start;
      // A call after the start: only a timed snapshot can see it, because the outbound runner
      // never flushes.
      yield* Effect.sleep("100 millis");
      counted();
      yield* Effect.sleep("1200 millis");
      expect(yield* observed(sent)).toContain("packages/sample/src/counted.ts:counted:called:1");
    }),
  );

  it.live("stops waiting for Fallow Cloud after the time limit", () =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", hangingFetch);
      const counted = yield* loadCountedModule;
      const coverage = runnerCoverage(onSettings, "tool-runner");
      yield* coverage.start;
      counted();
      const [elapsed] = yield* Effect.timed(coverage.flush);
      expect(Duration.toMillis(elapsed)).toBeLessThan(3_000);
    }),
  );
});
