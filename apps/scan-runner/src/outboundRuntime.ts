import { OutboundTransport } from "@isagentready/outbound-transport";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { runnerImageSettings } from "./containerSettings.ts";
import { coverageSettings, runnerCoverage } from "./fallowCloud/runnerCoverage.ts";
import { containerTestSetup } from "./fixtures/testEnv.ts";
import { serveOutbound } from "./outbound/serve.ts";
import { OUTBOUND_RUNNER_MAX_INSTANCES, OutboundRunner } from "./OutboundRunner.ts";
import { pinnedTransport, transportMode } from "./transport/pinnedTransport.ts";

const fixturesSetting = Config.String("SCAN_RUNNER_FIXTURES").pipe(Config.withDefault(""));
const gateSetting = Config.String("SCAN_RUNNER_STARTUP_GATE").pipe(Config.withDefault(""));

const outboundRunnerProgram = Effect.gen(function* () {
  const { setup } = yield* containerTestSetup("outbound");
  // The host keeps this container warm for 30 seconds after the last call. The beacon of this
  // runner takes and sends a snapshot every 10 seconds, so no call waits for a send.
  const coverage = runnerCoverage(coverageSettings(process.env), "outbound-runner");
  const startCoverage = yield* Effect.cached(coverage.start);
  const transport = pinnedTransport(
    transportMode({ fixtures: yield* fixturesSetting, gate: yield* gateSetting }),
  );
  const service = yield* Effect.service(OutboundTransport).pipe(Effect.provide(transport.layer));
  const serve = serveOutbound(service, transport.trustedAddresses);
  return OutboundRunner.of({
    ready: () => Effect.as(Effect.andThen(startCoverage, setup), true as const),
    outbound: (call) =>
      Effect.andThen(setup, serve(call)).pipe(
        Effect.tapDefect((defect) => coverage.captureError(defect)),
      ),
  });
});

/**
 * The container program. Alchemy bundles it into the image from `main`.
 * The `lite` instance type (1/16 vCPU, 256 MiB) is enough: the program
 * parses no page, and each body is at most 256 KiB out and 2 MiB in.
 */
export default OutboundRunner.make(
  {
    main: import.meta.url,
    runtime: "node",
    ...runnerImageSettings(process.env, "outbound-runner"),
    instanceType: "lite",
    maxInstances: OUTBOUND_RUNNER_MAX_INSTANCES,
  },
  outboundRunnerProgram,
);
