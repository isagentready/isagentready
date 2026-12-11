/**
 * The guards print no character of an argument (public issues #186, #187, #190 and #191). The
 * property runs the guards in the order of the deploy entry (`guardCommand`, then
 * `deployTarget`) over generated arguments. Each refusal must be a fixed text of
 * `support/refusals.ts`. Most generated arguments put a payload next to a known flag, because
 * each earlier echo came from such an argument.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { commandTarget } from "../src/check.ts";
import { guardCommand } from "../src/stages.ts";
import { ArgumentPart, argumentOf, isFixedRefusal } from "./support/refusals.ts";

/**
 * One generated command. Without one valid `--stage`, `guardCommand` refuses each command, so most
 * commands put `--stage <stage>` before or after the generated arguments.
 */
const Case = Schema.Struct({
  before: Schema.Array(ArgumentPart),
  after: Schema.Array(ArgumentPart),
  stage: Schema.Literals(["pr-12", "prd", "none"]),
  environment: Schema.Literals(["preview", "production"]),
  command: Schema.Literals(["deploy", "destroy"]),
});

const argumentsOf = (input: typeof Case.Type): ReadonlyArray<string> => [
  ...Arr.map(input.before, argumentOf),
  ...(input.stage === "none" ? [] : ["--stage", input.stage]),
  ...Arr.map(input.after, argumentOf),
];

describe("the guards of stack-deploy and stack-destroy", () => {
  it.effect.prop(
    "refuse with a fixed text only",
    { input: Case },
    ({ input }) =>
      Effect.gen(function* () {
        const args = argumentsOf(input);
        const refusal = yield* Effect.flip(
          guardCommand(args, { ISAGENTREADY_ENV: input.environment }).pipe(
            Effect.andThen(commandTarget(input.command, args)),
          ),
        ).pipe(Effect.option);
        if (refusal._tag === "Some") {
          expect(isFixedRefusal(refusal.value.message), refusal.value.message).toBe(true);
        }
      }),
    { arbitrary: { runs: 5000 } },
  );

  it.effect.each([
    "--profileSAMPLE123",
    "-\nSAMPLE",
    "-cSAMPLE",
    "--token=SAMPLE",
    "--t\u00f6kenSAMPLE",
    "--profile SAMPLE",
    "\u001b[31mSAMPLE",
  ])("refuse %j with a fixed text only", (arg) =>
    Effect.forEach(["deploy", "destroy"] as const, (command) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(
          guardCommand(["--stage", "x", arg], {}).pipe(
            Effect.andThen(commandTarget(command, ["--stage", "x", arg])),
          ),
        );
        expect(isFixedRefusal(error.message), error.message).toBe(true);
        expect(error.message).not.toContain("SAMPLE");
      }),
    ),
  );
});
