import { defaultCheckers } from "@isagentready/scanner/scanner";
import * as Effect from "effect/Effect";
import { AUDIT_RUNNER_MAX_INSTANCES, AuditRunner } from "./AuditRunner.ts";
import { withTestHooks } from "./fixtures/testHooks.ts";
import { runnerImageSettings } from "./containerSettings.ts";
import { coverageSettings, runnerCoverage } from "./fallowCloud/runnerCoverage.ts";
import { containerTestSetup } from "./fixtures/testEnv.ts";
import { fetcherLayers } from "./transport/fetcherLayers.ts";
import { makeAuditRunner } from "./audit/runner.ts";

const auditRunnerProgram = Effect.gen(function* () {
  const { fixtures, setup } = yield* containerTestSetup("audit");
  const coverage = runnerCoverage(coverageSettings(process.env), "audit-runner");
  const startCoverage = yield* Effect.cached(coverage.start);
  const runner = yield* makeAuditRunner({
    ...(fixtures ? { checkers: withTestHooks(defaultCheckers) } : {}),
    onWorkStart: coverage.beginWindow,
    onWorkFinish: coverage.flush,
  }).pipe(Effect.provide(fetcherLayers(fixtures).layer));
  return AuditRunner.of({
    ready: () => Effect.as(Effect.andThen(startCoverage, setup), true as const),
    // The host can destroy the container after any step, so the runner flushes inside its permit before each answer.
    prepare: (request) => Effect.andThen(setup, runner.prepare(request)),
    nextPage: (request) => Effect.andThen(setup, runner.nextPage(request)),
  });
});

/**
 * The audit runner program. Alchemy bundles it into its own image from
 * `main`. It has its own instances (`AUDIT_RUNNER_MAX_INSTANCES`), so the
 * audits and the free scans never wait for the same instance.
 */
export default AuditRunner.make(
  {
    main: import.meta.url,
    runtime: "node",
    ...runnerImageSettings(process.env, "audit-runner"),
    instanceType: "basic",
    maxInstances: AUDIT_RUNNER_MAX_INSTANCES,
  },
  auditRunnerProgram,
);
