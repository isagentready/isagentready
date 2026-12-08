/**
 * Deploy-time build configuration for API Worker runtime coverage (docs/operations/fallow-cloud.md).
 *
 * `worker.ts` loads this module only through a dynamic import inside its Alchemy Worker props
 * Effect, so workerd never imports or evaluates it at Worker startup. Keeping
 * `oxc-coverage-instrument` in `external` prevents the native instrumenter from entering the
 * Worker bundle whether coverage is on or off.
 */
import { istanbulPlugin, type IstanbulPlugin } from "@isagentready/coverage-instrument";
import * as Str from "effect/String";

const PUBLISHABLE_INGEST_KEY_PREFIX = "fallow_pub_k1_";
const SERVER_INGEST_KEY_PREFIX = "fallow_srv_k1_";
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** Alchemy's default workerd externals plus the build-time native coverage instrumenter. */
const WORKER_EXTERNALS = ["lightningcss", "fsevents", "oxc-coverage-instrument"];

/** The root of the repository as a POSIX path (deploy hosts run macOS or Linux). */
const repositoryRoot = decodeURIComponent(new URL("../../../..", import.meta.url).pathname);

const hasCoverageKeys = (variables: NodeJS.ProcessEnv): boolean => {
  const key = variables["FALLOW_INGEST_KEY"] ?? "";
  const sha = variables["FALLOW_COMMIT_SHA"] ?? "";
  return (
    (Str.startsWith(PUBLISHABLE_INGEST_KEY_PREFIX)(key) ||
      Str.startsWith(SERVER_INGEST_KEY_PREFIX)(key)) &&
    COMMIT_SHA.test(sha)
  );
};

/** The Worker `build` props that keep the instrumenter external and enable counters when keys are set. */
type WorkerCoverageBuild = {
  readonly build: {
    readonly input: {
      readonly external: Array<string>;
      readonly plugins?: Array<IstanbulPlugin>;
    };
  };
};

/** Returns the Worker `build` props for the current deploy environment. */
export const workerCoverageBuild = (variables: NodeJS.ProcessEnv): WorkerCoverageBuild => ({
  build: {
    input: {
      external: [...WORKER_EXTERNALS],
      ...(hasCoverageKeys(variables) ? { plugins: [istanbulPlugin(repositoryRoot)] } : {}),
    },
  },
});
