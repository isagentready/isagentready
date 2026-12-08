/**
 * The deferral step of the "Commit messages" workflow. It reads the pull
 * request description from `PR_BODY` and checks that each deferral links an
 * issue. See `deferrals.ts`. It exits with code 1 when a deferral links no
 * issue, and with code 2 when it cannot verify a reference.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import { findDeferrals, formatFailure } from "./deferrals.ts";
import { exitWith, GithubCheckError, reportCheckError } from "./errors.ts";
import { githubIssueLookup, untrackedDeferrals } from "./issues.ts";

const program = Effect.gen(function* () {
  const body = yield* Config.withDefault(Config.String("PR_BODY"), "");
  const repository = yield* Config.withDefault(Config.String("GITHUB_REPOSITORY"), "");
  const token = yield* Config.option(Config.String("GITHUB_TOKEN"));
  const untracked = yield* untrackedDeferrals(
    findDeferrals(body),
    repository,
    githubIssueLookup(Option.getOrUndefined(token)),
  );
  if (untracked.length === 0) {
    yield* Console.log("Each deferral in the pull request description links an issue.");
    return;
  }
  yield* Console.error(formatFailure(untracked));
  yield* exitWith(1);
}).pipe(
  Effect.mapError((error) =>
    error._tag === "@isagentready/github-checks/GithubCheckError"
      ? error
      : new GithubCheckError({ message: `Cannot read the configuration: ${error.message}` }),
  ),
  reportCheckError,
  Effect.provide(FetchHttpClient.layer),
);

NodeRuntime.runMain(program);
