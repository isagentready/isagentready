/**
 * Consented browser runtime coverage and client runtime signals for Fallow Cloud
 * (docs/operations/fallow-cloud.md).
 *
 * Loaded lazily after hydration and started only for sampled sessions whose visitor granted
 * current analytics consent. Uses memory-only budget state (no browser storage), strips free-text
 * error messages and non-asset stack frames, resets counters/baselines on opt-in or re-enable, and
 * closes a per-instance send gate before teardown so withdrawal never flushes pending data.
 */
import {
  createBrowserBeacon,
  type BeaconConfig,
  type BrowserBeacon,
  type CoveragePayload,
} from "@fallow-cli/beacon/browser";
import { withBlockCapture } from "@fallow-cli/beacon/browser-blocks";
import { stopErrorCapture, withErrorCapture } from "@fallow-cli/beacon/errors";
import { withErrorBreakdown } from "@fallow-cli/beacon/errors-breakdown";
import {
  createBrowserPerformance,
  type BrowserPerformance,
  type PerformanceHost,
} from "@fallow-cli/beacon/performance";
import { withScriptChunks } from "@fallow-cli/beacon/script-chunks";
import {
  createSelfProfiler,
  type SelfProfiler,
  type SelfProfilerHost,
} from "@fallow-cli/beacon/self-profiler";
import { withWallTime } from "@fallow-cli/beacon/wall-time";
import type { BrowserCoverageConfig } from "../shell/context.ts";

/** Fraction of consented sessions sampled for browser runtime coverage and client signals. */
export const BROWSER_COVERAGE_SAMPLE_RATE = 0.1;

const FLUSH_INTERVAL_MS = 30_000;
const ASSET_SCRIPT_PATH = /^\/assets\/[^/?#]+\.(?:[mc]?js)$/;
const ignoreMismatch = (): void => undefined;

type ErrorGroupPayload = NonNullable<ReturnType<NonNullable<BeaconConfig["beforeSendError"]>>>;
type BudgetStateStorage = NonNullable<BeaconConfig["budgetStateStorage"]>;

/** Memory-only budget pause storage so Fallow Cloud writes nothing to browser localStorage. */
const createMemoryBudgetStorage = (): BudgetStateStorage => {
  const store = new Map<string, string>();
  return {
    read: (key) => store.get(key) ?? null,
    write: (key, value) => {
      store.set(key, value);
    },
    remove: (key) => {
      store.delete(key);
    },
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const resetNumericCounters = (counters: unknown): void => {
  if (Array.isArray(counters)) {
    for (let index = 0; index < counters.length; index += 1) {
      if (typeof counters[index] === "number") {
        counters[index] = 0;
      }
    }
    return;
  }
  if (!isRecord(counters)) {
    return;
  }
  for (const key of Object.keys(counters)) {
    if (typeof counters[key] === "number") {
      counters[key] = 0;
    }
  }
};

const resetBranchMap = (branches: unknown): void => {
  if (!isRecord(branches)) {
    return;
  }
  for (const key of Object.keys(branches)) {
    const arms = branches[key];
    if (Array.isArray(arms)) {
      for (let index = 0; index < arms.length; index += 1) {
        if (typeof arms[index] === "number") {
          arms[index] = 0;
        }
      }
    }
  }
};

/**
 * Resets accumulated Istanbul counters in `globalThis.__coverage__` (both full-mode maps and
 * compact-mode function counter arrays) to zero so activity that ran before opt-in or while
 * consent was withdrawn is never reported after enabling.
 */
export const resetIstanbulCoverageCounters = (coverage: unknown): void => {
  if (!isRecord(coverage)) {
    return;
  }
  for (const key of Object.keys(coverage)) {
    const file = coverage[key];
    if (!isRecord(file)) {
      continue;
    }
    resetNumericCounters(file["f"]);
    resetNumericCounters(file["s"]);
    resetBranchMap(file["b"]);
  }
};

const WALL_TIME_NUMERIC_FIELDS = ["samples", "totalMs", "selfMs", "maxTotalMs"] as const;

const resetWallTimeEntry = (entry: unknown): void => {
  if (!isRecord(entry)) {
    return;
  }
  for (const field of WALL_TIME_NUMERIC_FIELDS) {
    if (typeof entry[field] === "number") {
      entry[field] = 0;
    }
  }
  const histogram = entry["histogram"];
  if (!Array.isArray(histogram)) {
    return;
  }
  for (let index = 0; index < histogram.length; index += 1) {
    if (typeof histogram[index] === "number") {
      histogram[index] = 0;
    }
  }
};

/**
 * Resets accumulated wall-time aggregates in `globalThis.__fallow_wall_time__` to zero so timing
 * samples from before opt-in or while consent was withdrawn are never reported after enabling.
 */
export const resetIstanbulWallTimeCounters = (wallTime: unknown): void => {
  if (!isRecord(wallTime)) {
    return;
  }
  for (const key of Object.keys(wallTime)) {
    const file = wallTime[key];
    if (!isRecord(file) || !isRecord(file["f"])) {
      continue;
    }
    for (const entry of Object.values(file["f"])) {
      resetWallTimeEntry(entry);
    }
  }
};

const currentScriptResourcePaths = (): ReadonlySet<string> => {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
    return new Set();
  }
  const origin = typeof location === "undefined" ? null : location.origin;
  const paths = new Set<string>();
  for (const entry of performance.getEntriesByType("resource")) {
    const name = Reflect.get(entry, "name");
    if (typeof name !== "string" || !URL.canParse(name)) {
      continue;
    }
    const parsed = new URL(name);
    if (origin !== null && parsed.origin !== origin) {
      continue;
    }
    paths.add(parsed.pathname);
  }
  return paths;
};

/**
 * Normalizes a frame URL to a same-origin `/assets/*.js` path, or null for any document URL,
 * third-party script or non-asset path so page paths and scanned domains never leave the browser.
 */
const safeAssetFrameUrl = (rawUrl: string, origin: string | null): string | null => {
  if (ASSET_SCRIPT_PATH.test(rawUrl)) {
    return rawUrl;
  }
  if (!URL.canParse(rawUrl)) {
    return null;
  }
  const parsed = new URL(rawUrl);
  if (origin !== null && parsed.origin !== origin) {
    return null;
  }
  return ASSET_SCRIPT_PATH.test(parsed.pathname) ? parsed.pathname : null;
};

/**
 * Sanitizes an error group: drops when not allowed, keeps only same-origin JS asset stack frames,
 * replaces free-text messages with the error type and omits route paths.
 */
export const sanitizeBrowserErrorGroup = (
  group: ErrorGroupPayload,
  origin: string | null,
): ErrorGroupPayload | null => {
  const frames = group.stack.flatMap((frame) => {
    const safeUrl = safeAssetFrameUrl(frame.url, origin);
    return safeUrl === null ? [] : [{ ...frame, url: safeUrl }];
  });
  if (frames.length === 0) {
    return null;
  }
  const { route: _omitted, ...rest } = group;
  return {
    ...rest,
    message: group.type,
    stack: frames,
  };
};

const filterBaselineChunks = (
  payload: CoveragePayload,
  baselineScripts: ReadonlySet<string>,
): CoveragePayload => {
  if (baselineScripts.size === 0 || payload.scriptChunks === undefined) {
    return payload;
  }
  const kept = payload.scriptChunks.filter((path) => !baselineScripts.has(path));
  if (kept.length === payload.scriptChunks.length) {
    return payload;
  }
  if (kept.length === 0) {
    const { scriptChunks: _omitted, ...rest } = payload;
    return rest;
  }
  return { ...payload, scriptChunks: kept };
};

/** Wraps `PerformanceObserver` so opting in later never replays pre-consent buffered LoAF entries. */
const nonBufferedPerformanceHost = (): PerformanceHost | undefined => {
  if (typeof PerformanceObserver === "undefined") {
    return undefined;
  }
  const NativeObserver = PerformanceObserver;
  const NonBufferedObserver = class {
    static readonly supportedEntryTypes = NativeObserver.supportedEntryTypes;
    readonly #inner: PerformanceObserver;
    constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
      this.#inner = new NativeObserver((list) => {
        callback({ getEntries: () => list.getEntries() });
      });
    }
    observe(init: Record<string, unknown>): void {
      this.#inner.observe({ ...init, buffered: false });
    }
    disconnect(): void {
      this.#inner.disconnect();
    }
  };
  return {
    PerformanceObserver: NonBufferedObserver,
    ...(typeof document === "undefined" ? {} : { document }),
    now: () => performance.now(),
    random: () => Math.random(),
  };
};

/** The running collectors of one consented browser session. */
type ActiveBrowserCollectors = {
  readonly stop: () => void;
};

/** Runtime options passed to each started collector session. */
type CollectorSessionOptions = {
  readonly isPermitted: () => boolean;
  readonly resetBaseline: boolean;
  readonly origin?: string | null | undefined;
  readonly performanceHost?: PerformanceHost | undefined;
  readonly profilerHost?: SelfProfilerHost | undefined;
};

/** Factory that creates and starts the Fallow Cloud collectors. Tests pass a fake. */
type BrowserCollectorsFactory = (
  config: BrowserCoverageConfig,
  session: CollectorSessionOptions,
) => ActiveBrowserCollectors;

/**
 * Builds the `createBrowserBeacon` configuration with opt-in branch ranges, loaded script chunks
 * and client error capture with breakdown. `withErrorBreakdown` wraps inside `withErrorCapture`
 * as required by `@fallow-cli/beacon/errors-breakdown`.
 */
export const browserBeaconConfig = (
  config: BrowserCoverageConfig,
  options?: {
    readonly isAllowed?: () => boolean;
    readonly baselineScripts?: ReadonlySet<string>;
    readonly origin?: string | null | undefined;
    readonly budgetStateStorage?: BudgetStateStorage;
  },
): BeaconConfig => {
  const isAllowed = options?.isAllowed ?? (() => true);
  const baselineScripts = options?.baselineScripts ?? new Set<string>();
  const origin =
    options?.origin !== undefined
      ? options.origin
      : typeof location === "undefined"
        ? null
        : location.origin;
  return withWallTime(
    withBlockCapture(
      withScriptChunks(
        withErrorCapture(
          withErrorBreakdown({
            apiKey: config.apiKey,
            projectId: config.projectId,
            endpoint: config.endpoint,
            commitSha: config.commitSha,
            environment: "production",
            coverageOrigin: "production",
            runtimeSurface: "browser",
            captureWallTime: true,
            sampleRate: 1,
            flushIntervalMs: FLUSH_INTERVAL_MS,
            budgetStateStorage: options?.budgetStateStorage ?? createMemoryBudgetStorage(),
            beforeSend: (payload) =>
              isAllowed() ? filterBaselineChunks(payload, baselineScripts) : null,
            beforeSendError: (group) =>
              isAllowed() ? sanitizeBrowserErrorGroup(group, origin) : null,
            onRuntimeMismatch: ignoreMismatch,
          }),
        ),
      ),
    ),
  );
};

const startDefaultCollectors: BrowserCollectorsFactory = (config, session) => {
  let open = true;
  const isAllowed = (): boolean => open && session.isPermitted();
  const budgetStateStorage = createMemoryBudgetStorage();
  const baselineScripts = session.resetBaseline ? currentScriptResourcePaths() : new Set<string>();
  if (session.resetBaseline) {
    resetIstanbulCoverageCounters(Reflect.get(globalThis, "__coverage__"));
    resetIstanbulWallTimeCounters(Reflect.get(globalThis, "__fallow_wall_time__"));
  }
  const beaconConfig = browserBeaconConfig(config, {
    isAllowed,
    baselineScripts,
    origin: session.origin,
    budgetStateStorage,
  });
  const beacon: BrowserBeacon = createBrowserBeacon(beaconConfig);
  const baseSignalConfig = {
    apiKey: config.apiKey,
    projectId: config.projectId,
    endpoint: config.endpoint,
    commitSha: config.commitSha,
    environment: "production",
    coverageOrigin: "production" as const,
    runtimeSurface: "browser",
    sampleRate: 1,
    budgetStateStorage,
    beforeSend: (payload: CoveragePayload): CoveragePayload | null =>
      isAllowed() ? payload : null,
    onRuntimeMismatch: ignoreMismatch,
  };
  const perfHost =
    session.performanceHost ?? (session.resetBaseline ? nonBufferedPerformanceHost() : undefined);
  const performance: BrowserPerformance = createBrowserPerformance(baseSignalConfig, perfHost);
  const profiler: SelfProfiler = createSelfProfiler(baseSignalConfig, session.profilerHost);
  beacon.start();
  performance.start();
  profiler.start();
  return {
    stop: () => {
      // Close the per-instance gate before stopping so profiler.stop() cannot flush post-withdrawal.
      open = false;
      beacon.stop();
      stopErrorCapture(beaconConfig);
      performance.stop();
      void profiler.stop().catch(() => undefined);
    },
  };
};

export type BrowserCoverageController = {
  readonly setEnabled: (enabled: boolean) => void;
};

/** Options for `createBrowserCoverageController`. */
type ControllerOptions = {
  readonly isPermitted?: () => boolean;
  /** Fraction of sessions sampled once before installing any hooks. Default 0.1. */
  readonly sampleRate?: number;
  readonly random?: () => number;
  /** Whether activity already occurred while unconsented before the first enable. */
  readonly initiallyUnconsented?: boolean;
  readonly origin?: string | null | undefined;
  readonly performanceHost?: PerformanceHost | undefined;
  readonly profilerHost?: SelfProfilerHost | undefined;
  readonly startCollectors?: BrowserCollectorsFactory;
};

/**
 * Controls the lifecycle of browser coverage for one configuration. Samples once per session
 * before starting any collector, resets baselines after any unconsented/disabled interval, and
 * closes the per-instance send gate before stopping.
 */
export const createBrowserCoverageController = (
  config: BrowserCoverageConfig,
  options: ControllerOptions = {},
): BrowserCoverageController => {
  const startCollectors = options.startCollectors ?? startDefaultCollectors;
  const isPermitted = options.isPermitted ?? (() => true);
  const sampleRate = options.sampleRate ?? BROWSER_COVERAGE_SAMPLE_RATE;
  const random = options.random ?? Math.random;
  let active: ActiveBrowserCollectors | null = null;
  let sampled: boolean | null = null;
  let needsBaselineReset = options.initiallyUnconsented ?? false;

  return {
    setEnabled: (enabled) => {
      if (!enabled) {
        needsBaselineReset = true;
        if (active !== null) {
          active.stop();
          active = null;
        }
        return;
      }
      if (!isPermitted() || active !== null) {
        return;
      }
      sampled ??= random() < sampleRate;
      if (!sampled) {
        return;
      }
      const resetBaseline = needsBaselineReset;
      needsBaselineReset = false;
      active = startCollectors(config, {
        isPermitted,
        resetBaseline,
        origin: options.origin,
        performanceHost: options.performanceHost,
        profilerHost: options.profilerHost,
      });
    },
  };
};
