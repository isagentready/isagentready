import * as Cloudflare from "@alchemy.run/cloudflare";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";
import type { RunnerEvent, ScanRequest } from "./rpc/protocol.ts";

export { SCAN_RUNNER_MAX_INSTANCES, SCAN_RUNNER_SLOTS } from "./scan/instances.ts";

/**
 * The container that runs one scan at a time. This module holds only the
 * typed RPC shape. `runtime.ts` holds the program.
 *
 * `scan` returns a stream: the progress events of the scanner, then one
 * terminal event (`Completed`, `Failed` or `Busy`).
 */
export class ScanRunner extends Cloudflare.Container<
  ScanRunner,
  {
    /** Answers when the program serves. The host calls it before the deadline starts. */
    ready: () => Effect.Effect<true>;
    scan: (request: ScanRequest) => Stream.Stream<RunnerEvent>;
  }
>()("ScanRunner") {}
