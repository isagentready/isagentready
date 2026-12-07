/**
 * The start of the outbound runner. The wait for the program follows the
 * start wait of the host (`readyWaitMs`), so a stage with a longer wait does
 * not destroy a slow program after the default 30 seconds of `startRunner`.
 */
import type * as Effect from "effect/Effect";
import type { RunnerNotReady } from "../scans/errors.ts";
import { startRunner } from "../scans/runnerStart.ts";
import type { HostSettings } from "./host.ts";

type Failure = { readonly _tag: string; readonly message?: string };

/** The part of a container that `startRunner` uses. */
type Startable<E1 extends Failure, E2 extends Failure, R, R2> = Parameters<
  typeof startRunner<E1, E2, R, R2>
>[0];

/** The outbound container uses the 256 MiB lite class, so the V8 old space stays at 128 MiB. */
const MAX_OLD_SPACE_MB = 128;

export const outboundStart = <E1 extends Failure, E2 extends Failure, R, R2>(
  container: Startable<E1, E2, R, R2>,
  destroy: Effect.Effect<void, never, R2>,
  settings: HostSettings,
): Effect.Effect<void, RunnerNotReady, R | R2> =>
  startRunner(container, destroy, {
    maxOldSpaceSizeMb: MAX_OLD_SPACE_MB,
    readyTimeoutMs: settings.readyWaitMs,
  });
