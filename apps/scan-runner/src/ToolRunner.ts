import * as Cloudflare from "@alchemy.run/cloudflare";
import type { ToolRunOutcome, ToolRunRequest } from "@isagentready/tools/wire";
import type * as Effect from "effect/Effect";

/**
 * The container that runs the fetch modes of the free tools, one run at a
 * time. It is a separate container class from `ScanRunner`, with its own
 * instances, so tool runs and scans never wait for each other. This module
 * holds only the typed RPC shape. `toolRuntime.ts` holds the program.
 */
export class ToolRunner extends Cloudflare.Container<
  ToolRunner,
  {
    /** Answers when the program serves. The host calls it before the deadline starts. */
    ready: () => Effect.Effect<true>;
    run: (request: ToolRunRequest) => Effect.Effect<ToolRunOutcome>;
    /** Answers when the runner sent the counts of its last work. The host calls it before a destroy. */
    finish: () => Effect.Effect<true>;
  }
>()("ToolRunner") {}
