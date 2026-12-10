import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import type { InspectorApi, V8CpuProfile } from "@fallow-cli/beacon/profiler";
import { istanbulPlugin } from "@isagentready/coverage-instrument";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { gunzipSync } from "node:zlib";
import { vi } from "vite-plus/test";
import {
  coverageBeacon,
  coverageContainerSettings,
  coverageSettings,
  createSourceMapRemapper,
  FALLOW_PROJECT_ID,
  loadDirectorySourceMaps,
  normalizeSourcePath,
  runnerCoverage,
} from "../src/fallowCloud/runnerCoverage.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
/** Test values with the prefixes of ingest keys. They are not keys of Fallow Cloud. */
const TEST_INGEST_KEY = "fallow_pub_k1_lane-test-value";
const TEST_SERVER_INGEST_KEY = "fallow_srv_k1_lane-test-value";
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

/** Replaces `fetch`, records each request, and responds after `delay` while calling `onAck`. */
const recordDelayedFetch = (delay: Duration.Input, onAck: () => void): Array<Sent> => {
  const sent: Array<Sent> = [];
  vi.stubGlobal("fetch", (input: string, init: RequestInit): Promise<Response> => {
    const bytes = bodyBytes(init.body);
    const gzip = new Headers(init.headers).get("content-encoding") === "gzip";
    sent.push({ url: input, body: (gzip ? gunzipSync(bytes) : bytes).toString() });
    return Effect.runPromise(
      Effect.sleep(delay).pipe(
        Effect.map(() => {
          onAck();
          return new Response(null, { status: 202 });
        }),
      ),
    );
  });
  return sent;
};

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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, "__coverage__");
});

describe("coverageSettings", () => {
  it("is off without a key, with a full or read key or without a full commit SHA", () => {
    expect(coverageSettings({})).toBeNull();
    expect(coverageSettings({ FALLOW_COMMIT_SHA: SHA })).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: "fallow_live_k1_full", FALLOW_COMMIT_SHA: SHA }),
    ).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: "fallow_read_k1_readonly", FALLOW_COMMIT_SHA: SHA }),
    ).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: "0123abc" }),
    ).toBeNull();
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: "" }),
    ).toBeNull();
  });

  it("uses the default endpoint unless the environment gives one, and enables CPU profiling for server-ingest keys", () => {
    expect(
      coverageSettings({ FALLOW_INGEST_KEY: TEST_INGEST_KEY, FALLOW_COMMIT_SHA: SHA }),
    ).toEqual({
      ingestKey: TEST_INGEST_KEY,
      commitSha: SHA,
      endpoint: "https://api.fallow.cloud",
      projectId: FALLOW_PROJECT_ID,
      cpuProfile: false,
    });
    expect(
      coverageSettings({
        FALLOW_INGEST_KEY: TEST_SERVER_INGEST_KEY,
        FALLOW_COMMIT_SHA: SHA,
        FALLOW_API_URL: ENDPOINT,
        FALLOW_PROJECT_ID: "isagentready/isagentready",
      }),
    ).toEqual({
      ingestKey: TEST_SERVER_INGEST_KEY,
      commitSha: SHA,
      endpoint: ENDPOINT,
      projectId: "isagentready/isagentready",
      cpuProfile: true,
    });
  });
});

describe("normalizeSourcePath", () => {
  it("normalizes repository paths and node_modules paths and drops unknown paths", () => {
    expect(normalizeSourcePath("../packages/scanner/src/utf8.ts")).toBe(
      "packages/scanner/src/utf8.ts",
    );
    expect(
      normalizeSourcePath("../../../../../../../Users/dev/work/apps/scan-runner/src/runtime.ts"),
    ).toBe("apps/scan-runner/src/runtime.ts");
    expect(normalizeSourcePath("C:\\repo\\lib\\coverage-instrument\\src\\IstanbulPlugin.ts")).toBe(
      "lib/coverage-instrument/src/IstanbulPlugin.ts",
    );
    expect(
      normalizeSourcePath("../node_modules/.pnpm/effect@4.0.0/node_modules/effect/dist/Effect.js"),
    ).toBe("node_modules/effect/dist/Effect.js");
    expect(normalizeSourcePath("/tmp/unrelated/script.js")).toBeNull();
  });
});

/** A minimal V3 source map that maps line 1, col 0 of a bundle to line 10, col 4 of `source`. */
const singleEntryMapJson = (source: string): string =>
  // Line 1, col 0 -> source 0, line 9 (0-based = 1-based line 10), col 4 -> AASI
  `{"version":3,"sources":["${source}"],"names":[],"mappings":"AASI"}`;

const inlineMapComment = (source: string): string =>
  `//# sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(singleEntryMapJson(source), "utf8").toString("base64")}`;

const memoryFs = (directory: string, files: Record<string, string>) =>
  Layer.merge(
    FileSystem.layerNoop({
      readDirectory: (path) => Effect.succeed(path === directory ? Rec.keys(files) : []),
      readFileString: (path) => {
        const prefix = `${directory}/`;
        const name = Str.startsWith(prefix)(path) ? Str.slice(prefix.length)(path) : path;
        const content = files[name];
        return content === undefined
          ? Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "FileSystem",
                method: "readFileString",
                pathOrDescriptor: path,
              }),
            )
          : Effect.succeed(content);
      },
      realPath: (path) => Effect.succeed(path),
    }),
    Path.layer,
  );

describe("createSourceMapRemapper", () => {
  it.live("remaps from a sibling .map file or an inline base64 source map", () =>
    Effect.gen(function* () {
      const dir = "/app";
      const maps = yield* loadDirectorySourceMaps(dir).pipe(
        Effect.provide(
          memoryFs(dir, {
            "sibling.mjs": "export const x = 1;\n",
            "sibling.mjs.map": singleEntryMapJson(
              "../../../../Users/build/repo/packages/scanner/src/utf8.ts",
            ),
            "inline.mjs": `export const y = 2;\n${inlineMapComment("../apps/scan-runner/src/runtime.ts")}\n`,
            "crlf.mjs": `export const w = 4;\r\n${inlineMapComment("../apps/scan-runner/src/runtime.ts")}\r\n\r\n`,
            "literal.mjs": `export const example = "${inlineMapComment("../apps/scan-runner/src/runtime.ts")}";\n`,
            "unknown.mjs": `export const z = 3;\n${inlineMapComment("/private/machine/only.ts")}\n`,
          }),
        ),
      );

      const remap = createSourceMapRemapper(maps);
      expect(remap("/app/sibling.mjs", 1, 0)).toEqual({
        filePath: "packages/scanner/src/utf8.ts",
        line: 10,
        column: 4,
      });
      expect(remap("/app/inline.mjs", 1, 0)).toEqual({
        filePath: "apps/scan-runner/src/runtime.ts",
        line: 10,
        column: 4,
      });
      expect(remap("/app/crlf.mjs", 1, 0)).toEqual({
        filePath: "apps/scan-runner/src/runtime.ts",
        line: 10,
        column: 4,
      });
      expect(remap("/app/literal.mjs", 1, 0)).toBeNull();
      expect(remap("/app/unknown.mjs", 1, 0)).toBeNull();
      expect(remap("/app/missing.mjs", 1, 0)).toBeNull();
    }),
  );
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
    expect(settings.build?.output).toBeUndefined();
    expect(
      coverageContainerSettings(
        {
          FALLOW_INGEST_KEY: TEST_SERVER_INGEST_KEY,
          FALLOW_COMMIT_SHA: SHA,
        },
        "scan-runner",
      ).build?.output,
    ).toEqual({
      sourcemap: "inline",
      sourcemapExcludeSources: true,
    });
    expect(
      coverageContainerSettings(
        {
          FALLOW_INGEST_KEY: TEST_SERVER_INGEST_KEY,
          FALLOW_COMMIT_SHA: SHA,
        },
        "outbound-runner",
      ).build?.output,
    ).toBeUndefined();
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

const serverSettings = coverageSettings({
  FALLOW_INGEST_KEY: TEST_SERVER_INGEST_KEY,
  FALLOW_COMMIT_SHA: SHA,
  FALLOW_API_URL: ENDPOINT,
});

const fakeInspector = (
  profile: V8CpuProfile,
  onMethod?: (method: string) => void,
): { readonly api: InspectorApi; readonly methods: Array<string> } => {
  const methods: Array<string> = [];
  const api: InspectorApi = {
    url: () => undefined,
    createSession: () => ({
      connect: () => {
        methods.push("connect");
      },
      disconnect: () => {
        methods.push("disconnect");
      },
      post: (method, _params, callback) => {
        methods.push(method);
        onMethod?.(method);
        callback(null, method === "Profiler.stop" ? { profile } : undefined);
      },
    }),
  };
  return { api, methods };
};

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
      const coverage = runnerCoverage(onSettings, "outbound-runner", { flushIntervalMs: 300 });
      yield* Effect.ensuring(
        Effect.gen(function* () {
          yield* coverage.start;
          // A call after the start: only a timed snapshot can see it, because the outbound runner
          // never flushes.
          yield* Effect.sleep("100 millis");
          counted();
          yield* Effect.sleep("1200 millis");
          expect(yield* observed(sent)).toContain(
            "packages/sample/src/counted.ts:counted:called:1",
          );
        }),
        coverage.stop,
      );
    }),
  );

  it.live("captures and remaps a manual CPU profile window for server-ingest keys", () =>
    Effect.gen(function* () {
      const sent = recordFetch();
      const dir = "/app";
      const bundlePath = `${dir}/index.mjs`;
      const profile: V8CpuProfile = {
        nodes: [
          {
            id: 1,
            callFrame: {
              functionName: "(root)",
              url: "",
              lineNumber: -1,
              columnNumber: -1,
            },
            children: [2],
          },
          {
            id: 2,
            callFrame: {
              functionName: "decodeUtf8",
              url: `file://${bundlePath}`,
              lineNumber: 0,
              columnNumber: 0,
            },
            hitCount: 5,
          },
        ],
        samples: [2, 2, 2, 2, 2],
        startTime: 0,
        endTime: 5000,
      };
      const inspector = fakeInspector(profile);
      const coverage = runnerCoverage(serverSettings, "scan-runner", {
        inspectorApi: inspector.api,
        sourceMapDir: dir,
      });
      yield* Effect.ensuring(
        Effect.gen(function* () {
          yield* coverage.start.pipe(
            Effect.provide(
              memoryFs(dir, {
                "index.mjs": `export const decodeUtf8 = () => 1;\n${inlineMapComment("../../../../Users/build/repo/packages/scanner/src/utf8.ts")}\n`,
              }),
            ),
          );
          yield* coverage.beginWindow;
          yield* coverage.flush;
        }),
        coverage.stop,
      );
      expect(inspector.methods).toContain("Profiler.start");
      expect(inspector.methods).toContain("Profiler.stop");
      const cpuRequests = Arr.filter(sent, (request) => Str.includes('"cpuProfile"')(request.body));
      expect(cpuRequests.length).toBe(1);
      const body = cpuRequests[0]?.body ?? "";
      expect(cpuRequests[0]?.url).toBe(`${ENDPOINT}/v1/ingest`);
      expect(body).toContain('"filePath":"packages/scanner/src/utf8.ts"');
      expect(body).toContain('"functionName":"decodeUtf8"');
      expect(body).toContain('"lineNumber":10');
      expect(body).toContain('"runtimeSurface":"scan-runner"');
      expect(body).not.toContain(TEST_SERVER_INGEST_KEY);
      expect(body).not.toContain("/Users/build/");
      expect(body).not.toContain(bundlePath);
    }),
  );

  it.live(
    "loads a slow cold-start source map before capture and preserves the upload budget on flush",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];
        const sent = recordDelayedFetch("850 millis", () => {
          events.push("upload_ack");
        });
        const dir = "/app";
        const bundlePath = `${dir}/index.mjs`;
        const profile: V8CpuProfile = {
          nodes: [
            {
              id: 1,
              callFrame: { functionName: "(root)", url: "", lineNumber: -1, columnNumber: -1 },
              children: [2],
            },
            {
              id: 2,
              callFrame: {
                functionName: "decodeUtf8",
                url: `file://${bundlePath}`,
                lineNumber: 0,
                columnNumber: 0,
              },
              hitCount: 5,
            },
          ],
          samples: [2, 2, 2, 2, 2],
          startTime: 0,
          endTime: 5000,
        };
        const inspector = fakeInspector(profile, (method) => {
          if (method === "Profiler.start" || method === "Profiler.stop") {
            events.push(method);
          }
        });
        const slowFs = Layer.merge(
          FileSystem.layerNoop({
            readDirectory: (path) => Effect.succeed(path === dir ? ["index.mjs"] : []),
            readFileString: (path) =>
              path === bundlePath
                ? Effect.sleep("1350 millis").pipe(
                    Effect.tap(() => Effect.sync(() => events.push("map_loaded"))),
                    Effect.as(
                      `export const decodeUtf8 = () => 1;\n${inlineMapComment("../../../../Users/build/repo/packages/scanner/src/utf8.ts")}\n`,
                    ),
                  )
                : Effect.fail(
                    PlatformError.systemError({
                      _tag: "NotFound",
                      module: "FileSystem",
                      method: "readFileString",
                      pathOrDescriptor: path,
                    }),
                  ),
            realPath: (path) => Effect.succeed(path),
          }),
          Path.layer,
        );
        const coverage = runnerCoverage(serverSettings, "scan-runner", {
          inspectorApi: inspector.api,
          sourceMapDir: dir,
        });
        const flushElapsed = yield* Effect.ensuring(
          Effect.gen(function* () {
            yield* coverage.start.pipe(Effect.provide(slowFs));
            yield* coverage.beginWindow;
            yield* Effect.sleep("15 millis");
            events.push("work_done");
            const [elapsed] = yield* Effect.timed(coverage.flush);
            events.push("flush_done");
            return elapsed;
          }),
          coverage.stop,
        );
        // Maps load before capture, capture stops immediately after work, and the 850 ms upload finishes inside the 2 s cap.
        expect(events).toEqual([
          "map_loaded",
          "Profiler.start",
          "work_done",
          "Profiler.stop",
          "upload_ack",
          "flush_done",
        ]);
        expect(Duration.toMillis(flushElapsed)).toBeLessThan(1_800);
        const cpuRequests = Arr.filter(sent, (request) =>
          Str.includes('"cpuProfile"')(request.body),
        );
        expect(cpuRequests.length).toBe(1);
        const body = cpuRequests[0]?.body ?? "";
        expect(body).toContain('"filePath":"packages/scanner/src/utf8.ts"');
        expect(body).not.toContain(bundlePath);
      }),
  );

  it.live("keeps a manual CPU profile window open past 60 s and closes it at 200 s", () =>
    Effect.gen(function* () {
      vi.useFakeTimers();
      recordFetch();
      const inspector = fakeInspector({ nodes: [], startTime: 0, endTime: 0 });
      const coverage = runnerCoverage(serverSettings, "scan-runner", {
        inspectorApi: inspector.api,
      });
      yield* Effect.ensuring(
        Effect.gen(function* () {
          yield* coverage.start;
          yield* coverage.beginWindow;
          expect(inspector.methods).toContain("Profiler.start");
          expect(inspector.methods).not.toContain("Profiler.stop");
          yield* Effect.promise(() => vi.advanceTimersByTimeAsync(180_000));
          expect(inspector.methods).not.toContain("Profiler.stop");
          yield* Effect.promise(() => vi.advanceTimersByTimeAsync(20_000));
          expect(inspector.methods).toContain("Profiler.stop");
        }),
        coverage.stop,
      );
    }),
  );

  it.live("does not start the CPU profiler on outbound-runner even with a server-ingest key", () =>
    Effect.gen(function* () {
      recordFetch();
      const inspector = fakeInspector({ nodes: [], startTime: 0, endTime: 0 });
      const coverage = runnerCoverage(serverSettings, "outbound-runner", {
        flushIntervalMs: 60_000,
        inspectorApi: inspector.api,
      });
      yield* Effect.ensuring(
        Effect.gen(function* () {
          yield* coverage.start;
          yield* coverage.beginWindow;
          yield* coverage.flush;
        }),
        coverage.stop,
      );
      expect(inspector.methods).toEqual([]);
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
