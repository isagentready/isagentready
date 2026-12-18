/**
 * Consented browser runtime coverage and client runtime signals for Fallow Cloud
 * (docs/operations/fallow-cloud.md).
 *
 * Loaded lazily after hydration and started only when the visitor grants analytics consent.
 * Stopping removes global error hooks, stops interval flushes and ends active profiling windows.
 */
import {
  createBrowserBeacon,
  type BeaconConfig,
  type BrowserBeacon,
} from "@fallow-cli/beacon/browser";
import { withBlockCapture } from "@fallow-cli/beacon/browser-blocks";
import { stopErrorCapture, withErrorCapture } from "@fallow-cli/beacon/errors";
import { withErrorBreakdown } from "@fallow-cli/beacon/errors-breakdown";
import { createBrowserPerformance, type BrowserPerformance } from "@fallow-cli/beacon/performance";
import { withScriptChunks } from "@fallow-cli/beacon/script-chunks";
import { createSelfProfiler, type SelfProfiler } from "@fallow-cli/beacon/self-profiler";
import type { BrowserCoverageConfig } from "../shell/context.ts";

const FLUSH_INTERVAL_MS = 30_000;
const ignoreMismatch = (): void => undefined;

/** The running collectors of one consented browser session. */
type ActiveBrowserCollectors = {
  readonly stop: () => void;
};

/** Factory that creates and starts the Fallow Cloud collectors. Tests pass a fake. */
type BrowserCollectorsFactory = (config: BrowserCoverageConfig) => ActiveBrowserCollectors;

/**
 * Builds the `createBrowserBeacon` configuration with opt-in branch ranges, loaded script chunks
 * and client error capture with breakdown. `withErrorBreakdown` wraps inside `withErrorCapture`
 * as required by `@fallow-cli/beacon/errors-breakdown`.
 */
export const browserBeaconConfig = (config: BrowserCoverageConfig): BeaconConfig =>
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
          sampleRate: 1,
          flushIntervalMs: FLUSH_INTERVAL_MS,
          onRuntimeMismatch: ignoreMismatch,
        }),
      ),
    ),
  );

const startDefaultCollectors: BrowserCollectorsFactory = (config) => {
  const beaconConfig = browserBeaconConfig(config);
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
    onRuntimeMismatch: ignoreMismatch,
  };
  const performance: BrowserPerformance = createBrowserPerformance(baseSignalConfig);
  const profiler: SelfProfiler = createSelfProfiler(baseSignalConfig);
  beacon.start();
  performance.start();
  profiler.start();
  return {
    stop: () => {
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

/**
 * Controls the lifecycle of browser coverage for one configuration. Repeated calls with the same
 * state do nothing; toggling off stops every collector and removes global error hooks.
 */
export const createBrowserCoverageController = (
  config: BrowserCoverageConfig,
  startCollectors: BrowserCollectorsFactory = startDefaultCollectors,
): BrowserCoverageController => {
  let active: ActiveBrowserCollectors | null = null;
  return {
    setEnabled: (enabled) => {
      if (enabled && active === null) {
        active = startCollectors(config);
      } else if (!enabled && active !== null) {
        active.stop();
        active = null;
      }
    },
  };
};
