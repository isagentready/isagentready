import * as Effect from "effect/Effect";
import { runnerImageSettings } from "./containerSettings.ts";
import { coverageSettings, runnerCoverage } from "./fallowCloud/runnerCoverage.ts";
import { containerTestSetup } from "./fixtures/testEnv.ts";
import { makeToolRunner } from "./tools/toolRunner.ts";
import { ToolRunner } from "./ToolRunner.ts";
import { fetcherLayers } from "./transport/fetcherLayers.ts";

/**
 * The highest number of tool runner instances, so the highest number of
 * tool runs at the same time. Each run has its own instance. The scan
 * runner has its own 4 instances, so a tool run never takes a scan slot.
 */
export const TOOL_RUNNER_MAX_INSTANCES = 3;

const toolRunnerProgram = Effect.gen(function* () {
  const { fixtures, setup } = yield* containerTestSetup("tool");
  const coverage = runnerCoverage(coverageSettings(process.env), "tool-runner");
  const startCoverage = yield* Effect.cached(coverage.start);
  const runner = yield* makeToolRunner({
    onWorkStart: coverage.beginWindow,
    onWorkFinish: coverage.flush,
  }).pipe(Effect.provide(fetcherLayers(fixtures).layer));
  return ToolRunner.of({
    ready: () => Effect.as(Effect.andThen(startCoverage, setup), true as const),
    // The host destroys the container after each run, so the runner flushes inside its permit before the answer.
    run: (request) => Effect.andThen(setup, runner.run(request)),
  });
});

/**
 * The container program. Alchemy bundles it into the image from `main`. The
 * `lite` instance type was not measured for tools; `basic` (1/4 vCPU,
 * 1 GiB) is the type of the scan runner, which parses pages of the same size.
 */
export default ToolRunner.make(
  {
    main: import.meta.url,
    runtime: "node",
    ...runnerImageSettings(process.env, "tool-runner"),
    instanceType: "basic",
    maxInstances: TOOL_RUNNER_MAX_INSTANCES,
  },
  toolRunnerProgram,
);
