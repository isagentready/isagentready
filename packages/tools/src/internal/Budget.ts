/**
 * The bounds of one tool run: a request budget, a total deadline and a body
 * limit. Every request goes through the scanner `Fetcher`, which the caller
 * builds on the pinned outbound transport.
 *
 * Elixir ran each tool in a task and killed it after its budget. Here the
 * deadline interrupts the run between requests, and the request count is
 * explicit, so a tool cannot send more requests than its design needs.
 */
import { type FetchError } from "@isagentready/scanner/fetch-errors";
import {
  Fetcher,
  FetcherConfigOverride,
  type PageResult,
  type TextResult,
} from "@isagentready/scanner/fetcher";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import { RequestBudgetExceeded, ToolTimeout, UnexpectedStatus, Unreachable } from "../Errors.ts";

export interface ToolBudget {
  /** The most requests of one run. Redirects inside one request do not count. */
  readonly maxRequests: number;
  /** The deadline of the whole run. */
  readonly deadline: Duration.Input;
  /** The body limit of each response, in bytes. */
  readonly maxBodyBytes: number;
}

/** A fetch result as a value: a fetch error is a value, a spent budget is a failure. */
type Fetched<A> = Result.Result<A, FetchError>;

/** The fetches that the tools use, with the request budget in front of each. */
export interface ToolFetches {
  readonly page: (url: string) => Effect.Effect<Fetched<PageResult>, RequestBudgetExceeded>;
  readonly text: (url: string) => Effect.Effect<Fetched<TextResult>, RequestBudgetExceeded>;
  readonly textSameOrigin: (
    url: string,
  ) => Effect.Effect<Fetched<TextResult>, RequestBudgetExceeded>;
}

/**
 * Runs `use` with budgeted fetches. The run fails with `ToolTimeout` at the
 * deadline and with `RequestBudgetExceeded` before a request over the budget.
 */
export const withToolBudget = <A, E, R>(
  budget: ToolBudget,
  use: (fetches: ToolFetches) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ToolTimeout | RequestBudgetExceeded, R | Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Effect.service(Fetcher);
    const used = yield* Ref.make(0);
    const spend = Effect.flatMap(
      Ref.modify(used, (count): readonly [boolean, number] => [
        count < budget.maxRequests,
        count + 1,
      ]),
      (allowed) =>
        allowed
          ? Effect.void
          : Effect.fail(new RequestBudgetExceeded({ budget: budget.maxRequests })),
    );
    const guarded = <B>(request: Effect.Effect<B, FetchError>) =>
      Effect.andThen(spend, Effect.result(request));
    const fetches: ToolFetches = {
      page: (url) => guarded(fetcher.fetchPage(url)),
      text: (url) => guarded(fetcher.fetchText(url)),
      textSameOrigin: (url) => guarded(fetcher.fetchTextSameOrigin(url)),
    };
    return yield* use(fetches);
  }).pipe(
    Effect.provideService(FetcherConfigOverride, { maxBodySize: budget.maxBodyBytes }),
    Effect.timeoutOrElse({
      duration: budget.deadline,
      orElse: () => Effect.fail(new ToolTimeout()),
    }),
  );

/** The point in time, on the Effect `Clock`, that is `timeout` from now. */
export const deadlineAfter = (timeout: Duration.Input): Effect.Effect<number> =>
  Effect.map(Clock.currentTimeMillis, (now) => now + Duration.toMillis(timeout));

/**
 * Runs pure steps in order and checks the deadline on the Effect `Clock`
 * before each step. A Worker cannot stop synchronous code, so a pure
 * evaluation splits its work into steps of bounded size. All steps of one
 * evaluation share one deadline.
 */
export const runSteps = <A>(
  steps: ReadonlyArray<() => A>,
  deadline: number,
): Effect.Effect<ReadonlyArray<A>, ToolTimeout> =>
  Effect.gen(function* () {
    const results: Array<A> = [];
    for (const step of steps) {
      if ((yield* Clock.currentTimeMillis) >= deadline) {
        return yield* new ToolTimeout();
      }
      results.push(step());
      yield* Effect.yieldNow;
    }
    return results;
  });

/** A page with status 200, or `Unreachable` for a fetch error and `UnexpectedStatus` for another status. */
export const okPage = (
  result: Fetched<PageResult>,
): Effect.Effect<PageResult, Unreachable | UnexpectedStatus> => {
  if (Result.isFailure(result)) {
    return Effect.fail(new Unreachable());
  }
  return result.success.status === 200
    ? Effect.succeed(result.success)
    : Effect.fail(new UnexpectedStatus({ status: result.success.status }));
};
