import { defaultCheckers } from "@isagentready/scanner/scanner";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { runnerImageSettings } from "./containerSettings.ts";
import { coverageSettings, runnerCoverage } from "./fallowCloud/runnerCoverage.ts";
import { containerTestSetup } from "./fixtures/testEnv.ts";
import { withTestHooks } from "./fixtures/testHooks.ts";
import { makeScanRunner } from "./scan/runner.ts";
import { methodologyScoring } from "./scan/scoring.ts";
import { SCAN_RUNNER_MAX_INSTANCES, ScanRunner } from "./ScanRunner.ts";
import { fetcherLayers } from "./transport/fetcherLayers.ts";

/** The scan program with its transport, fetcher and scoring. */
const runnerLayers = (fixtures: boolean) => {
  const { trustedAddresses, layer } = fetcherLayers(fixtures);
  return { trustedAddresses, layer: Layer.merge(layer, methodologyScoring) };
};

const scanRunnerProgram = Effect.gen(function* () {
  const { fixtures, setup } = yield* containerTestSetup("scan");
  const coverage = runnerCoverage(coverageSettings(process.env), "scan-runner");
  const startCoverage = yield* Effect.cached(coverage.start);
  const { trustedAddresses, layer } = runnerLayers(fixtures);
  const runner = yield* makeScanRunner({
    trustedAddresses,
    ...(fixtures ? { checkers: withTestHooks(defaultCheckers) } : {}),
    onWorkStart: coverage.beginWindow,
    onWorkError: coverage.captureError,
    onWorkFinish: coverage.flush,
  }).pipe(Effect.provide(layer));
  return ScanRunner.of({
    ready: () => Effect.as(Effect.andThen(startCoverage, setup), true as const),
    // The runner flushes inside its permit after the terminal event. The host destroys the container at the end of the stream.
    scan: (request) => Stream.unwrap(Effect.as(setup, runner.scan(request))),
  });
});

/**
 * The container program. Alchemy bundles it into the image from `main`. The
 * transport and the fetcher are built one time, so the DNS channel lives as
 * long as the container.
 */
export default ScanRunner.make(
  {
    main: import.meta.url,
    runtime: "node",
    ...runnerImageSettings(process.env, "scan-runner"),
    instanceType: "basic",
    maxInstances: SCAN_RUNNER_MAX_INSTANCES,
  },
  scanRunnerProgram,
);
