/**
 * The runtime coverage of the runner containers for Fallow Cloud
 * (docs/operations/fallow-cloud.md).
 *
 * - Coverage is on only when the deploy gives an ingest-only key (`FALLOW_INGEST_KEY`) and the
 *   full commit SHA (`FALLOW_COMMIT_SHA`). `tools/deploy` sets the SHA. Local development, the
 *   test lanes and the preview stage have no key, so the runners build no counters and send
 *   nothing.
 * - With coverage on, `istanbulPlugin` adds counters to the bundle, and the beacon sends the
 *   function counts. A payload holds file paths, function names, counts, the commit SHA and the
 *   runner name. It holds no request, URL, address or scanned domain.
 * - The host destroys a scan, tool or audit container after its work. These runners take no
 *   timed snapshot (`manual`): they send the counts before each answer (`RunnerCoverage.flush`),
 *   with a time limit. The host keeps the outbound runner warm for 30 seconds after a call, so
 *   that runner takes and sends a snapshot every 10 seconds and no call waits for a send.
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
} from "@fallow-cli/beacon";
import { istanbulPlugin, type IstanbulPlugin } from "@isagentready/coverage-instrument";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { fileURLToPath } from "node:url";

/** The project of this repository in Fallow Cloud. */
export const FALLOW_PROJECT_ID = "BartWaardenburg/isagentready.com";

const DEFAULT_ENDPOINT = "https://api.fallow.cloud";
const INGEST_KEY_PREFIX = "fallow_pub_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** The four runner containers. Fallow Cloud compares each one with the same runner of another deploy. */
type RunnerSurface = "scan-runner" | "tool-runner" | "audit-runner" | "outbound-runner";

/** The coverage settings of one deploy. */
type CoverageSettings = {
  readonly ingestKey: string;
  readonly commitSha: string;
  readonly endpoint: string;
  readonly projectId: string;
};

type Variables = NodeJS.ProcessEnv;

/**
 * The coverage settings from the environment, or null when coverage is off. A key without the
 * ingest-only prefix or a SHA that is not a full commit SHA turns coverage off.
 */
export const coverageSettings = (variables: Variables): CoverageSettings | null => {
  const ingestKey = variables["FALLOW_INGEST_KEY"] ?? "";
  const commitSha = variables["FALLOW_COMMIT_SHA"] ?? "";
  const endpoint = variables["FALLOW_API_URL"] ?? "";
  const projectId = Str.trim(variables["FALLOW_PROJECT_ID"] ?? "");
  return Str.startsWith(INGEST_KEY_PREFIX)(ingestKey) && COMMIT_SHA.test(commitSha)
    ? {
        ingestKey,
        commitSha,
        endpoint: endpoint === "" ? DEFAULT_ENDPOINT : endpoint,
        projectId: projectId === "" ? FALLOW_PROJECT_ID : projectId,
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

/** The longest wait for one send of the counts. A slow Fallow Cloud does not hold a scan longer. */
const FLUSH_LIMIT = "2 seconds";

/** The start and the send of the counts of one runner. Both do nothing without settings. */
type RunnerCoverage = {
  /**
   * Starts the beacon one time. Alchemy also evaluates a container program on the deploy
   * machine, so a runner runs this effect at its first `ready` call, which happens only in the
   * container.
   */
  readonly start: Effect.Effect<void>;
  /** Sends the counts since the last send, and waits at most `FLUSH_LIMIT`. It never fails. */
  readonly flush: Effect.Effect<void>;
};

/** The coverage of one runner. A test can give a shorter `flushIntervalMs`. */
export const runnerCoverage = (
  settings: CoverageSettings | null,
  surface: RunnerSurface,
  flushIntervalMs?: number,
): RunnerCoverage => {
  let beacon: NodeBeacon | null = null;
  const start = Effect.sync(() => {
    beacon ??= coverageBeacon(settings, surface, flushIntervalMs);
    beacon?.start();
  });
  const flush = Effect.suspend(() => {
    const started = beacon;
    return started === null
      ? Effect.void
      : Effect.tryPromise(() => started.flush()).pipe(Effect.timeout(FLUSH_LIMIT), Effect.ignore);
  });
  return { start: settings === null ? Effect.void : start, flush };
};

/** The root of the repository: the counters use paths relative to it. */
const repositoryRoot = fileURLToPath(new URL("../../../..", import.meta.url));

/** The container settings that coverage adds. They are empty when coverage is off. */
export type CoverageContainerSettings = {
  readonly env?: Record<string, string>;
  readonly external?: Array<string>;
  readonly autoInstallExternals?: boolean;
  readonly build?: { readonly input: { readonly plugins: Array<IstanbulPlugin> } };
};

/**
 * The bundle and environment settings of a runner image for the deploy.
 *
 * - The instrumenter stays external and the image does not install it: the container runs the
 *   instrumented code and never loads the instrumenter.
 * - Without coverage, the bundle has no counters and the environment does not change. The
 *   bundle still holds the beacon and the plugin code, but no runner starts the beacon.
 */
export const coverageContainerSettings = (variables: Variables): CoverageContainerSettings => {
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
    build: { input: { plugins: [istanbulPlugin(repositoryRoot)] } },
  };
};
