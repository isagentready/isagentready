/**
 * The runtime coverage and CPU profiling of the runner containers for Fallow Cloud
 * (docs/operations/fallow-cloud.md).
 *
 * - Coverage is on only when the deploy gives an ingest key (`FALLOW_INGEST_KEY`, prefix
 *   `fallow_pub_k1_` or `fallow_srv_k1_`) and the full commit SHA (`FALLOW_COMMIT_SHA`).
 *   `tools/deploy` sets the SHA. Local development, the test lanes and the preview stage have no
 *   key, so the runners build no counters and send nothing.
 * - With coverage on, `istanbulPlugin` adds counters to the bundle, and the beacon sends the
 *   function counts. A payload holds file paths, function names, counts, the commit SHA and the
 *   runner name. It holds no request, URL, address or scanned domain.
 * - When `FALLOW_INGEST_KEY` is a server-ingest key (`fallow_srv_k1_`), the scan, tool and audit
 *   runners also emit inline source maps without embedded source text and run `createCpuProfiler`
 *   in manual window mode (`beginWindow` / `endWindow`). Inline maps travel inside `index.mjs` and
 *   `*.js` chunks into the container image (`@alchemy.run/cloudflare` copies `index.mjs` and `*.js`
 *   only, not `*.map`). Bundled frames remap locally through `node:module` `SourceMap` to
 *   repository-relative paths before upload.
 * - The host destroys a scan, tool or audit container after its work. These runners take no
 *   timed snapshot (`manual`): they send the counts and profile before each answer
 *   (`RunnerCoverage.flush`), with a time limit. The host keeps the outbound runner warm for 30
 *   seconds after a call, so that runner takes and sends a snapshot every 10 seconds and no call
 *   waits for a send.
 * - A bundle file can hold functions that run only in a Worker or on the deploy machine. A
 *   runner cannot see those calls, so a function outside `apps/scan-runner/` that did not run
 *   goes out as `untracked`, not as `never_called`.
 * - A full key (`fallow_live_k1_`) never reaches a container: a runner fetches untrusted sites.
 */
import {
  createNodeBeacon,
  type BeaconConfig,
  type CoveragePayload,
  type NodeBeacon,
  type RemappedPosition,
} from "@fallow-cli/beacon";
import {
  createCpuProfiler,
  type CpuProfiler,
  type InspectorApi,
} from "@fallow-cli/beacon/profiler";
import { istanbulPlugin, type IstanbulPlugin } from "@isagentready/coverage-instrument";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { SourceMap, type SourceMapPayload } from "node:module";
import { fileURLToPath } from "node:url";

/** The project of this repository in Fallow Cloud. */
export const FALLOW_PROJECT_ID = "BartWaardenburg/isagentready.com";

const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const PUBLISHABLE_INGEST_KEY_PREFIX = "fallow_pub_k1_";
const SERVER_INGEST_KEY_PREFIX = "fallow_srv_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** The four runner containers. Fallow Cloud compares each one with the same runner of another deploy. */
export type RunnerSurface = "scan-runner" | "tool-runner" | "audit-runner" | "outbound-runner";

/** The coverage settings of one deploy. */
type CoverageSettings = {
  readonly ingestKey: string;
  readonly commitSha: string;
  readonly endpoint: string;
  readonly projectId: string;
  /** True when the key is a server-ingest key (`fallow_srv_k1_`), which accepts CPU profiles. */
  readonly cpuProfile: boolean;
};

type Variables = NodeJS.ProcessEnv;

const isIngestKey = (key: string): boolean =>
  Str.startsWith(PUBLISHABLE_INGEST_KEY_PREFIX)(key) ||
  Str.startsWith(SERVER_INGEST_KEY_PREFIX)(key);

/**
 * The coverage settings from the environment, or null when coverage is off. A key without an
 * ingest prefix (`fallow_pub_k1_` or `fallow_srv_k1_`) or a SHA that is not a full commit SHA
 * turns coverage off.
 */
export const coverageSettings = (variables: Variables): CoverageSettings | null => {
  const ingestKey = variables["FALLOW_INGEST_KEY"] ?? "";
  const commitSha = variables["FALLOW_COMMIT_SHA"] ?? "";
  const endpoint = variables["FALLOW_API_URL"] ?? "";
  const projectId = Str.trim(variables["FALLOW_PROJECT_ID"] ?? "");
  return isIngestKey(ingestKey) && COMMIT_SHA.test(commitSha)
    ? {
        ingestKey,
        commitSha,
        endpoint: endpoint === "" ? DEFAULT_ENDPOINT : endpoint,
        projectId: projectId === "" ? FALLOW_PROJECT_ID : projectId,
        cpuProfile: Str.startsWith(SERVER_INGEST_KEY_PREFIX)(ingestKey),
      }
    : null;
};

/** How each runner takes its snapshots. */
const SEND_PLANS: Record<
  RunnerSurface,
  Pick<BeaconConfig, "snapshotSchedule" | "flushIntervalMs">
> = {
  "scan-runner": { snapshotSchedule: "manual" },
  "tool-runner": { snapshotSchedule: "manual" },
  "audit-runner": { snapshotSchedule: "manual" },
  "outbound-runner": { snapshotSchedule: "interval", flushIntervalMs: 10_000 },
};

/** The files that only the runner containers run. */
const RUNNER_ONLY = "apps/scan-runner/";

/**
 * Marks each function outside the runner files that did not run as `untracked`: a Worker or the
 * deploy machine can run it, and a runner cannot see that.
 */
const untrackSharedCode = (payload: CoveragePayload): CoveragePayload => ({
  ...payload,
  functions: Arr.map(payload.functions, (entry) =>
    entry.hitCount === 0 && !Str.startsWith(RUNNER_ONLY)(entry.filePath)
      ? { ...entry, trackingState: "untracked" }
      : entry,
  ),
});

const REPO_SOURCE_PATH = /(?:^|\/)((?:apps|packages|lib)\/[^/]+\/src\/.+)$/;
const NODE_MODULES_PART = "node_modules/";

/**
 * Normalizes a source-map `originalSource` to a repository-relative path or a `node_modules/...`
 * path so no absolute build-machine path reaches Fallow Cloud. Returns null for unknown paths.
 */
export const normalizeSourcePath = (source: string): string | null => {
  const posix = Str.replaceAll("\\", "/")(source);
  const nodeModulesAt = Str.lastIndexOf(NODE_MODULES_PART)(posix);
  if (Option.isSome(nodeModulesAt)) {
    return Str.slice(nodeModulesAt.value)(posix);
  }
  const match = REPO_SOURCE_PATH.exec(posix);
  return match?.[1] ?? null;
};

const isSourceMapPayload = (value: unknown): value is SourceMapPayload =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "version") === "number" &&
  typeof Reflect.get(value, "mappings") === "string" &&
  Arr.isArray(Reflect.get(value, "sources"));

const INLINE_SOURCE_MAP_PREFIX = `${"/"}/# sourceMappingURL=data:application/json;`;
const BASE64_MARKER = "base64,";
const decodeUnknownJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const parseSourceMapJson = (json: string): SourceMap | null => {
  const parsed = decodeUnknownJson(json);
  if (Option.isNone(parsed) || !isSourceMapPayload(parsed.value)) {
    return null;
  }
  const payload = parsed.value;
  return Option.getOrNull(Effect.runSync(Effect.option(Effect.try(() => new SourceMap(payload)))));
};

/** Extracts an inline base64 source map from the last non-empty line of a bundled file. */
const extractInlineSourceMap = (code: string): SourceMap | null => {
  const markerAt = Str.lastIndexOf(INLINE_SOURCE_MAP_PREFIX)(code);
  if (Option.isNone(markerAt)) {
    return null;
  }
  if (markerAt.value > 0 && code[markerAt.value - 1] !== "\n") {
    return null;
  }
  const tail = Str.trimEnd(Str.slice(markerAt.value)(code));
  if (Str.includes("\n")(tail)) {
    return null;
  }
  const base64At = Str.indexOf(BASE64_MARKER)(tail);
  if (Option.isNone(base64At)) {
    return null;
  }
  const encoded = Str.slice(base64At.value + BASE64_MARKER.length)(tail);
  return parseSourceMapJson(Buffer.from(encoded, "base64").toString("utf8"));
};

const isBundleScript = (name: string): boolean =>
  Str.endsWith(".mjs")(name) || Str.endsWith(".js")(name);

/**
 * Reads sibling `.map` files or inline base64 source maps for every `.mjs` and `.js` file in
 * `directory`. Unreadable files are skipped.
 */
export const loadDirectorySourceMaps = (
  directory: string,
): Effect.Effect<ReadonlyMap<string, SourceMap>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs
      .readDirectory(directory)
      .pipe(Effect.orElseSucceed((): Array<string> => []));
    const entrySet = new Set(entries);
    const maps = new Map<string, SourceMap>();
    for (const name of Arr.filter(entries, isBundleScript)) {
      const fullPath = path.join(directory, name);
      const sibling = entrySet.has(`${name}.map`)
        ? yield* fs.readFileString(`${fullPath}.map`).pipe(
            Effect.map(parseSourceMapJson),
            Effect.orElseSucceed(() => null),
          )
        : null;
      const sourceMap =
        sibling ??
        (yield* fs.readFileString(fullPath).pipe(
          Effect.map(extractInlineSourceMap),
          Effect.orElseSucceed(() => null),
        ));
      if (sourceMap === null) {
        continue;
      }
      maps.set(fullPath, sourceMap);
      const resolved = yield* fs.realPath(fullPath).pipe(Effect.orElseSucceed(() => fullPath));
      if (resolved !== fullPath) {
        maps.set(resolved, sourceMap);
      }
    }
    return maps;
  });

/**
 * Remaps a bundled runtime frame `(filePath, 1-based line, 0-based column)` using the preloaded
 * source maps for the bundle directory.
 */
export const createSourceMapRemapper =
  (maps: ReadonlyMap<string, SourceMap>): NonNullable<BeaconConfig["remapPosition"]> =>
  (filePath, line, column): RemappedPosition | null => {
    const sourceMap = maps.get(filePath);
    if (sourceMap === undefined) {
      return null;
    }
    const entry = sourceMap.findEntry(line - 1, column);
    if (!("originalSource" in entry) || typeof entry.originalSource !== "string") {
      return null;
    }
    const normalized = normalizeSourcePath(entry.originalSource);
    if (normalized === null) {
      return null;
    }
    return {
      filePath: normalized,
      line: entry.originalLine + 1,
      column: entry.originalColumn,
    };
  };

/** The beacon configuration of one runner. It reads only the counters of the bundle. */
const beaconConfig = (settings: CoverageSettings, surface: RunnerSurface): BeaconConfig => ({
  apiKey: settings.ingestKey,
  projectId: settings.projectId,
  endpoint: settings.endpoint,
  commitSha: settings.commitSha,
  coverageOrigin: "production",
  coverageSource: "istanbul",
  runtimeSurface: surface,
  ...SEND_PLANS[surface],
  beforeSend: untrackSharedCode,
  // Workers Logs keep these lines. They name the reason, never the key.
  onRuntimeMismatch: (detail) => {
    Effect.runSync(Effect.logError(`Fallow Cloud coverage is off in ${surface}: ${detail.reason}`));
  },
  onFallback: () => {
    Effect.runSync(
      Effect.logError(`Fallow Cloud refused the coverage of ${surface} or has no coverage source`),
    );
  },
});

/** The beacon of one runner, or null without settings. A null beacon sends nothing. */
export const coverageBeacon = (
  settings: CoverageSettings | null,
  surface: RunnerSurface,
  flushIntervalMs?: number,
): NodeBeacon | null =>
  settings === null
    ? null
    : createNodeBeacon({
        ...beaconConfig(settings, surface),
        ...(flushIntervalMs === undefined ? {} : { flushIntervalMs }),
      });

const shouldProfile = (settings: CoverageSettings | null, surface: RunnerSurface): boolean =>
  settings !== null && settings.cpuProfile && SEND_PLANS[surface].snapshotSchedule === "manual";

/**
 * Safety cutoff for one manual CPU profile window. Covers the longest runner
 * deadlines (150 s scan and audit page, 180 s audit prepare) with margin.
 */
const MAX_MANUAL_WINDOW_MS = 200_000;

/**
 * The manual CPU profiler of a scan, tool or audit runner when `FALLOW_INGEST_KEY` is a
 * server-ingest key (`fallow_srv_k1_`), or null otherwise.
 */
const coverageProfiler = (
  settings: CoverageSettings | null,
  surface: RunnerSurface,
  sourceMaps: ReadonlyMap<string, SourceMap>,
  inspectorApi?: InspectorApi,
): CpuProfiler | null =>
  shouldProfile(settings, surface) && settings !== null
    ? createCpuProfiler(
        {
          ...beaconConfig(settings, surface),
          schedule: "manual",
          maxManualWindowMs: MAX_MANUAL_WINDOW_MS,
          remapPosition: createSourceMapRemapper(sourceMaps),
        },
        inspectorApi,
      )
    : null;

/** The longest wait for one send of the counts or profile. A slow Fallow Cloud does not hold a scan longer. */
const FLUSH_LIMIT = "2 seconds";
const BEGIN_WINDOW_LIMIT = "1 second";
/**
 * Budget for decoding bundle source maps once during container `ready()`.
 * `runnerStart` allows 30 seconds for `ready()`, while cold 1/4 vCPU boots can
 * exceed 1 second when decoding inline maps for large bundles.
 */
const SOURCE_MAP_LOAD_LIMIT = "5 seconds";

const loadProfilerMaps = (
  surface: RunnerSurface,
  sourceMapDir: string | undefined,
): Effect.Effect<ReadonlyMap<string, SourceMap>> =>
  Effect.gen(function* () {
    const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
    const path = yield* Effect.serviceOption(Path.Path);
    if (Option.isNone(fs) || Option.isNone(path)) {
      return new Map<string, SourceMap>();
    }
    const directory = sourceMapDir ?? path.value.dirname(fileURLToPath(import.meta.url));
    const maps = yield* loadDirectorySourceMaps(directory).pipe(
      Effect.provideService(FileSystem.FileSystem, fs.value),
      Effect.provideService(Path.Path, path.value),
      Effect.timeout(SOURCE_MAP_LOAD_LIMIT),
      Effect.orElseSucceed((): ReadonlyMap<string, SourceMap> => new Map()),
    );
    if (maps.size === 0) {
      yield* Effect.logWarning(`Fallow Cloud CPU profiler loaded no source maps for ${surface}`);
    }
    return maps;
  });

/** Optional overrides for tests. */
type RunnerCoverageOptions = {
  readonly flushIntervalMs?: number;
  readonly inspectorApi?: InspectorApi;
  readonly sourceMapDir?: string;
};

/** The start, manual CPU window, and send of one runner. All do nothing without settings. */
type RunnerCoverage = {
  /**
   * Starts the beacon (and manual CPU profiler with `fallow_srv_k1_`) one time. Alchemy also
   * evaluates a container program on the deploy machine, so a runner runs this effect at its first
   * `ready` call, which happens only in the container.
   */
  readonly start: Effect.Effect<void>;
  /** Starts one manual CPU profile window when CPU profiling is active. It never fails. */
  readonly beginWindow: Effect.Effect<void>;
  /** Ends any active CPU window and sends counts and profiles, waiting at most `FLUSH_LIMIT`. It never fails. */
  readonly flush: Effect.Effect<void>;
  /** Stops the beacon and CPU profiler and releases the inspector guard. It never fails. */
  readonly stop: Effect.Effect<void>;
};

/** The coverage and optional CPU profiler of one runner. */
export const runnerCoverage = (
  settings: CoverageSettings | null,
  surface: RunnerSurface,
  options?: RunnerCoverageOptions,
): RunnerCoverage => {
  let beacon: NodeBeacon | null = null;
  let profiler: CpuProfiler | null = null;
  const start = Effect.gen(function* () {
    beacon ??= coverageBeacon(settings, surface, options?.flushIntervalMs);
    beacon?.start();
    if (profiler === null && shouldProfile(settings, surface)) {
      const maps = yield* loadProfilerMaps(surface, options?.sourceMapDir);
      profiler = coverageProfiler(settings, surface, maps, options?.inspectorApi);
    }
    profiler?.start();
  });
  const beginWindow = Effect.suspend(() => {
    const active = profiler;
    return active === null
      ? Effect.void
      : Effect.tryPromise(() => active.beginWindow()).pipe(
          Effect.timeout(BEGIN_WINDOW_LIMIT),
          Effect.ignore,
        );
  });
  const flush = Effect.suspend(() => {
    const startedBeacon = beacon;
    const startedProfiler = profiler;
    if (startedBeacon === null && startedProfiler === null) {
      return Effect.void;
    }
    const flushBeacon =
      startedBeacon === null
        ? Effect.void
        : Effect.tryPromise(() => startedBeacon.flush()).pipe(Effect.ignore);
    const flushProfiler =
      startedProfiler === null
        ? Effect.void
        : Effect.tryPromise(() => startedProfiler.endWindow()).pipe(
            Effect.ignore,
            Effect.andThen(Effect.tryPromise(() => startedProfiler.flush()).pipe(Effect.ignore)),
          );
    return Effect.all([flushBeacon, flushProfiler], { concurrency: "unbounded" }).pipe(
      Effect.timeout(FLUSH_LIMIT),
      Effect.ignore,
    );
  });
  const stop = Effect.suspend(() => {
    const startedBeacon = beacon;
    const startedProfiler = profiler;
    beacon = null;
    profiler = null;
    if (startedBeacon === null && startedProfiler === null) {
      return Effect.void;
    }
    const stopBeacon =
      startedBeacon === null
        ? Effect.void
        : Effect.tryPromise(() => startedBeacon.stop()).pipe(Effect.ignore);
    const stopProfiler =
      startedProfiler === null
        ? Effect.void
        : Effect.tryPromise(() => startedProfiler.stop()).pipe(Effect.ignore);
    return Effect.all([stopBeacon, stopProfiler], { concurrency: "unbounded" }).pipe(
      Effect.timeout(FLUSH_LIMIT),
      Effect.ignore,
    );
  });
  return settings === null
    ? {
        start: Effect.void,
        beginWindow: Effect.void,
        flush: Effect.void,
        stop: Effect.void,
      }
    : { start, beginWindow, flush, stop };
};

/** The root of the repository: the counters use paths relative to it. */
const repositoryRoot = fileURLToPath(new URL("../../../..", import.meta.url));

/** The container settings that coverage adds. They are empty when coverage is off. */
export type CoverageContainerSettings = {
  readonly env?: Record<string, string>;
  readonly external?: Array<string>;
  readonly autoInstallExternals?: boolean;
  readonly build?: {
    readonly input: { readonly plugins: Array<IstanbulPlugin> };
    readonly output?: {
      readonly sourcemap: "inline";
      readonly sourcemapExcludeSources: true;
    };
  };
};

/**
 * The bundle and environment settings of a runner image for the deploy.
 *
 * - The instrumenter stays external and the image does not install it: the container runs the
 *   instrumented code and never loads the instrumenter.
 * - Without coverage, the bundle has no counters and the environment does not change. The
 *   bundle still holds the beacon and the plugin code, but no runner starts the beacon.
 * - With a server-ingest key (`fallow_srv_k1_`), profiling runners (`scan-runner`, `tool-runner`,
 *   `audit-runner`) also emit inline source maps without embedded source text so
 *   `createCpuProfiler` can remap bundled frames locally inside the container image.
 *   `outbound-runner` does not profile and omits inline source maps.
 */
export const coverageContainerSettings = (
  variables: Variables,
  surface: RunnerSurface = "scan-runner",
): CoverageContainerSettings => {
  const settings = coverageSettings(variables);
  const external = { external: ["oxc-coverage-instrument"], autoInstallExternals: false };
  if (settings === null) {
    return external;
  }
  const endpoint = variables["FALLOW_API_URL"] ?? "";
  const projectId = Str.trim(variables["FALLOW_PROJECT_ID"] ?? "");
  return {
    ...external,
    env: {
      FALLOW_INGEST_KEY: settings.ingestKey,
      FALLOW_COMMIT_SHA: settings.commitSha,
      ...(endpoint === "" ? {} : { FALLOW_API_URL: endpoint }),
      ...(projectId === "" ? {} : { FALLOW_PROJECT_ID: projectId }),
    },
    build: {
      input: { plugins: [istanbulPlugin(repositoryRoot)] },
      ...(shouldProfile(settings, surface)
        ? { output: { sourcemap: "inline" as const, sourcemapExcludeSources: true as const } }
        : {}),
    },
  };
};
