/**
 * The DCO step of the "Commit messages" workflow:
 *
 *   git log --no-merges --format=%H%x1f%ae%x1f%(trailers:key=Signed-off-by)%x1e <base>..HEAD > log.txt
 *   node tools/github/src/dco-main.ts log.txt
 *
 * It exits with code 1 when a commit has no sign-off by its author.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { checkDco, parseLog } from "./dco.ts";
import { exitWith, GithubCheckError, reportCheckError } from "./errors.ts";

const program = Effect.gen(function* () {
  const logFile = process.argv[2];
  if (logFile === undefined) {
    return yield* new GithubCheckError({ message: "Give the path of the git log output." });
  }
  const fs = yield* FileSystem.FileSystem;
  const output = yield* fs
    .readFileString(logFile)
    .pipe(
      Effect.mapError(
        (error) => new GithubCheckError({ message: `Cannot read ${logFile}: ${error.message}` }),
      ),
    );
  const result = checkDco(parseLog(output));
  if (result.ok) {
    yield* Console.log("Each commit has a Signed-off-by line of its author.");
    return;
  }
  yield* Console.error("These commits have no Signed-off-by line that matches the author:");
  yield* Effect.forEach(result.missing, (sha) => Console.error(`  ${sha}`));
  yield* Console.error(
    "Sign off with `git commit --amend -S -s`, or `git rebase -S --signoff <base>` for several commits.",
  );
  yield* Console.error("See the Developer Certificate of Origin section in CONTRIBUTING.md.");
  yield* exitWith(1);
}).pipe(reportCheckError, Effect.provide(NodeServices.layer));

NodeRuntime.runMain(program);
