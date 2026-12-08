/**
 * The tool program of the tool runner container: one fetch tool run in, one
 * outcome out. The container runs one tool at a time. A second request while
 * a tool runs gets `Busy` at once.
 *
 * Each run calls a checked entry point of `packages/tools`, so the input
 * check, the request budget, the body limit and the deadline of the tool
 * apply. The API Worker spent the quota unit of the run before it sent the
 * request, so the run gets a quota that allows exactly that one unit.
 *
 * The container cannot stop a run from inside: a fetched page is hostile
 * input, and JavaScript cannot interrupt synchronous code. The hosting
 * Durable Object destroys the container at its deadline. See
 * docs/architecture/tools-runtime.md.
 */
import { Fetcher } from "@isagentready/scanner/fetcher";
import { draftLlmsTxt } from "@isagentready/tools/llms-txt-generator";
import { prepaidToolQuota } from "@isagentready/tools/quota";
import { testFetchedRobots } from "@isagentready/tools/robots-tester";
import { validateFetchedPage } from "@isagentready/tools/structured-data-validator";
import {
  toolFailure,
  type ToolError,
  type ToolRunOutcome,
  type ToolRunRequest,
  type ToolRunStats,
} from "@isagentready/tools/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

type Completed = Exclude<ToolRunOutcome, { readonly _tag: "Failed" | "Busy" }>;
type Result = {
  readonly [Tag in Completed["_tag"]]: Omit<Extract<Completed, { _tag: Tag }>, "stats">;
}[Completed["_tag"]];

/** Runs the entry point of a request. Each error of the entry point stays in the error channel. */
const dispatch = (request: ToolRunRequest): Effect.Effect<Result, ToolError, Fetcher> => {
  switch (request._tag) {
    case "RobotsFetch":
      return Effect.map(
        testFetchedRobots({ caller: request.caller, url: request.url, path: request.path }),
        (result) => ({ _tag: "Robots" as const, result }),
      ).pipe(Effect.provide(prepaidToolQuota));
    case "LlmsDraft":
      return Effect.map(
        draftLlmsTxt({ caller: request.caller, url: request.url, pagesLabel: request.pagesLabel }),
        (result) => ({ _tag: "Llms" as const, result }),
      ).pipe(Effect.provide(prepaidToolQuota));
    case "StructuredDataFetch":
      return Effect.map(
        validateFetchedPage({ caller: request.caller, url: request.url }),
        (result) => ({ _tag: "StructuredData" as const, result }),
      ).pipe(Effect.provide(prepaidToolQuota));
    default: {
      const exhaustive: never = request;
      return exhaustive;
    }
  }
};

const statsSince = (startedAt: number): Effect.Effect<ToolRunStats> =>
  Effect.map(Clock.currentTimeMillis, (now) => {
    const memory = process.memoryUsage();
    return {
      run_ms: now - startedAt,
      rss_bytes: memory.rss,
      heap_used_bytes: memory.heapUsed,
    };
  });

interface ToolRunnerShape {
  readonly run: (request: ToolRunRequest) => Effect.Effect<ToolRunOutcome>;
}

interface ToolRunnerOptions {
  /** Runs inside the single-run permit before an accepted tool run starts. */
  readonly onWorkStart?: Effect.Effect<void>;
  /** Runs inside the single-run permit after an accepted tool run completes or exits. */
  readonly onWorkFinish?: Effect.Effect<void>;
}

/** Builds the tool program on the fetcher of the pinned transport. */
export const makeToolRunner = (
  options: ToolRunnerOptions = {},
): Effect.Effect<ToolRunnerShape, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const permit = yield* Semaphore.make(1);

    const execute = (request: ToolRunRequest): Effect.Effect<ToolRunOutcome> =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        const result = yield* dispatch(request).pipe(
          Effect.provideService(Fetcher, fetcher),
          Effect.result,
        );
        const stats = yield* statsSince(startedAt);
        return result._tag === "Success"
          ? { ...result.success, stats }
          : { _tag: "Failed" as const, failure: toolFailure(result.failure), stats };
      });

    const run = (request: ToolRunRequest): Effect.Effect<ToolRunOutcome> =>
      permit
        .withPermitsIfAvailable(1)(
          (options.onWorkStart ?? Effect.void).pipe(
            Effect.andThen(execute(request)),
            Effect.ensuring(options.onWorkFinish ?? Effect.void),
          ),
        )
        .pipe(Effect.map(Option.getOrElse((): ToolRunOutcome => ({ _tag: "Busy" }))));

    return { run };
  });
