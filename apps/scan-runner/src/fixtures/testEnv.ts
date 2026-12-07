/**
 * The test settings of a container program. Only the stack lane sets them.
 * The scan, tool, audit and outbound runners read the same variables.
 *
 * - `SCAN_RUNNER_FIXTURES`: `1` starts the local fixture sites.
 * - `SCAN_RUNNER_STARTUP_GATE`: a URL that must answer `open` before the
 *   container serves.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { waitForStartupGate } from "./startupGate.ts";

const fixturesEnabled = Config.String("SCAN_RUNNER_FIXTURES").pipe(Config.withDefault(""));
const startupGate = Config.String("SCAN_RUNNER_STARTUP_GATE").pipe(Config.withDefault(""));

/**
 * Whether fixture mode is on, and the setup that the first `ready` call
 * waits for. Alchemy also evaluates a container program on the deploy
 * machine while it resolves the stack, so the gate waits only at the first
 * `ready` call, which happens only in the container.
 */
export const containerTestSetup = (
  runner: "scan" | "tool" | "audit" | "outbound",
): Effect.Effect<
  { readonly fixtures: boolean; readonly setup: Effect.Effect<void> },
  Config.ConfigError
> =>
  Effect.gen(function* () {
    const fixtures = (yield* fixturesEnabled) === "1";
    const gate = yield* startupGate;
    // Each runner has its own gate path.
    const url = runner === "scan" ? gate : `${gate}${runner}-runner`;
    const setup = yield* Effect.cached(
      fixtures && gate !== "" ? waitForStartupGate(url) : Effect.void,
    );
    return { fixtures, setup };
  });
