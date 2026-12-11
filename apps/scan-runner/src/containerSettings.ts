import {
  coverageContainerSettings,
  type CoverageContainerSettings,
  type RunnerSurface,
} from "./fallowCloud/runnerCoverage.ts";

/**
 * Alchemy builds each runner from this image. Before an update, verify its trust store and its
 * JA4 fingerprint (`docs/development/scanner-identity.md`).
 */
const RUNNER_IMAGE =
  "node:22.23.5-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb";

/**
 * Each runner image uses this digest. Only test lanes enable fixtures.
 * Workers Logs keep the output of each runner (docs/operations/observability.md).
 * A deploy with a Fallow Cloud key also adds the coverage settings (`fallowCloud/runnerCoverage.ts`).
 */
export const runnerImageSettings = (
  variables: NodeJS.ProcessEnv,
  surface: RunnerSurface,
): Omit<CoverageContainerSettings, "env"> & {
  image: string;
  env: Record<string, string>;
  observability: { logs: { enabled: boolean } };
} => {
  const { env: coverageEnv, ...coverage } = coverageContainerSettings(variables, surface);
  return {
    ...coverage,
    image: RUNNER_IMAGE,
    observability: { logs: { enabled: true } },
    env: {
      SCAN_RUNNER_FIXTURES:
        variables.ALCHEMY_TEST_STAGE === undefined ? "" : (variables.SCAN_RUNNER_FIXTURES ?? ""),
      SCAN_RUNNER_STARTUP_GATE: variables.SCAN_RUNNER_STARTUP_GATE ?? "",
      ...coverageEnv,
    },
  };
};
