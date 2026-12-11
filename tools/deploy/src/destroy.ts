/**
 * The entry of `tools/deploy/bin/stack-destroy`. It runs inside `varlock run`. The arguments go to
 * `alchemy destroy` and must name the stage, for example `--stage pr-12`. The script refuses a stage that does not match
 * `ISAGENTREADY_ENV` (`stages.ts`) before Alchemy starts: `alchemy destroy` does not run the
 * program of the stack, so the stack cannot refuse a destroy itself.
 */
import * as Effect from "effect/Effect";
import { commandTarget } from "./check.ts";
import { entryArguments, run, runEntry } from "./run.ts";
import { guardCommand } from "./stages.ts";

runEntry(
  Effect.gen(function* () {
    const args = yield* entryArguments(process.argv);
    yield* guardCommand(args, process.env);
    // Alchemy prints an unknown flag in its error, so the entry refuses it first.
    yield* commandTarget("destroy", args);
    yield* run("alchemy", ["destroy", ...args], {});
  }),
);
