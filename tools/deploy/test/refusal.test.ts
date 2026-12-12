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
import * as Str from "effect/String";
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
          expect(isFixedRefusal(refusal.value.message, args.length), refusal.value.message).toBe(
            true,
          );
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
        expect(isFixedRefusal(error.message, 3), error.message).toBe(true);
        expect(error.message).not.toContain("SAMPLE");
      }),
    ),
  );

  /**
   * One command for each refusal of the argument check. The generated commands reach some
   * refusals rarely, so this list reaches each one directly (review of PR #195).
   */
  const REFUSED: ReadonlyArray<readonly ["deploy" | "destroy", ReadonlyArray<string>]> = [
    ["deploy", ["--stage", "x", "--bogus"]],
    ["deploy", ["--stage", "x", "a.ts"]],
    ["deploy", ["--stage", "x", "--help", "-h"]],
    ["deploy", ["--stage", "x", "--detect-drift", "--include", "App"]],
    ["deploy", ["--yes"]],
    ["deploy", ["--stage", "x.y"]],
    ["deploy", ["--stage", "x", "--include"]],
    ["deploy", ["--stage", "x", "--profile", "a", "--profile=b"]],
    ["destroy", ["--stage", "x", "--bogus"]],
    ["destroy", ["--stage", "x", "a.ts"]],
    ["destroy", ["--stage", "x", "--help", "-h"]],
    ["destroy", ["--stage", "x", "--include", "App"]],
    ["destroy", ["--yes"]],
    ["destroy", ["--stage", "x.y"]],
    ["destroy", ["--stage", "x", "--profile"]],
    ["destroy", ["--stage", "x", "--no-input", "--no-input"]],
  ];

  it.effect.each(REFUSED)("%s refuses %j with a fixed text", ([command, args]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(commandTarget(command, args));
      expect(isFixedRefusal(error.message, args.length), error.message).toBe(true);
    }),
  );

  it("accepts a position only when it is the position of an argument", () => {
    const text =
      "stack-destroy does not accept argument 3: argument 3 is a flag that the check does not know. The guard reads each argument as Alchemy does, so that Alchemy prints no argument in an error. Use --config <file>, --config=<file>, -c <file>, the config as the first argument or the config after --, and the flags --dry-run, --yes, -y, --no-input, --help, -h, --stage, --profile, --config, -c.";
    expect(isFixedRefusal(text, 3)).toBe(true);
    expect(isFixedRefusal(text, 2)).toBe(false);
    expect(
      isFixedRefusal(Str.replace("argument 3: argument 3", "argument 0: argument 0")(text), 3),
    ).toBe(false);
    expect(
      isFixedRefusal(Str.replace("argument 3: argument 3", "argument 3: argument 4")(text), 4),
    ).toBe(false);
    expect(
      isFixedRefusal(Str.replace("argument 3: argument 3", "argument N: argument N")(text), 3),
    ).toBe(false);
  });

  it.effect("lets the documented destroy forms reach Alchemy", () =>
    Effect.gen(function* () {
      yield* commandTarget("destroy", ["--stage", "x", "--no-input", "--yes"]);
      yield* commandTarget("destroy", ["--stage", "x", "--", "alchemy.run.ts"]);
      yield* commandTarget("destroy", ["alchemy.run.ts", "--stage", "x"]);
    }),
  );
});
