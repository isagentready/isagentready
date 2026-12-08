/**
 * The guard of the production stage (docs/operations/cutover.md, gap 2). The production stage
 * and the production values of Varlock go together: `prd` runs only with
 * `ISAGENTREADY_ENV=production`, and `ISAGENTREADY_ENV=production` runs only on `prd`. A deploy
 * or a destroy that breaks the rule stops before Alchemy starts.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { DeployError } from "./plan.ts";

/** The name of the production stage (migration plan, "Patterns from Maple"). */
export const PRODUCTION_STAGE = "prd";

/** The value of `ISAGENTREADY_ENV` that selects the production values (`.env.production`). */
const PRODUCTION_ENVIRONMENT = "production";

const STAGE_FLAG = "--stage";

/** The argument after which the Alchemy CLI reads no flag (`effect/src/cli/internal/lexer.ts`). */
const OPERANDS_SEPARATOR = "--";

const refuseStage = (message: string): Effect.Effect<never, DeployError> =>
  Effect.fail(new DeployError({ message }));

/** The value of one `--stage <name>` or `--stage=<name>` argument, or none for another argument. */
const stageValue = (args: ReadonlyArray<string>, index: number): Option.Option<string> => {
  const arg = args[index] ?? "";
  if (arg === STAGE_FLAG) {
    const next = args[index + 1] ?? "";
    return Option.some(Str.startsWith("-")(next) ? "" : next);
  }
  return Str.startsWith(`${STAGE_FLAG}=`)(arg)
    ? Option.some(Str.slice(STAGE_FLAG.length + 1)(arg))
    : Option.none();
};

/**
 * The stage of an Alchemy command. The command must name it exactly once with `--stage <name>` or
 * `--stage=<name>`. Without `--stage`, the Alchemy CLI reads `ALCHEMY_STAGE` from the environment
 * or from `.env`, treats an empty value as absent, and then uses `live_$USER`. The guard cannot
 * read each of these with certainty, so it refuses the command (issue #272).
 */
const stageOf = (args: ReadonlyArray<string>): Effect.Effect<string, DeployError> => {
  // The Alchemy CLI reads each argument after the first `--` as a positional argument.
  const flags = Arr.takeWhile(args, (arg) => arg !== OPERANDS_SEPARATOR);
  const stages = Arr.getSomes(Arr.map(flags, (_, index) => stageValue(flags, index)));
  const [stage, ...others] = stages;
  if (stage === undefined) {
    return refuseStage(
      "The command needs --stage <name>. Without it, Alchemy reads ALCHEMY_STAGE from the environment or from .env, or uses the user name, and the guard cannot read each of these with certainty.",
    );
  }
  if (Arr.isArrayNonEmpty(others)) {
    return refuseStage('The command names "--stage" more than once. Name the stage one time.');
  }
  return stage === ""
    ? refuseStage('"--stage" needs a value: name the stage, for example --stage pr-12.')
    : Effect.succeed(stage);
};

/** Lets the command run, or refuses it when the stage and `ISAGENTREADY_ENV` do not match. */
export const guardStage = (
  stage: string,
  environment: string | undefined,
): Effect.Effect<void, DeployError> => {
  const production = environment === PRODUCTION_ENVIRONMENT;
  if (stage === PRODUCTION_STAGE && !production) {
    return Effect.fail(
      new DeployError({
        message: `The stage ${PRODUCTION_STAGE} runs only with ISAGENTREADY_ENV=production. Set it, or name another stage.`,
      }),
    );
  }
  if (stage !== PRODUCTION_STAGE && production) {
    return Effect.fail(
      new DeployError({
        message: `ISAGENTREADY_ENV=production runs only on --stage ${PRODUCTION_STAGE}. The stage of this command is ${stage}.`,
      }),
    );
  }
  return Effect.void;
};

const ENV_FILE_FLAG = "--env-file";

/**
 * The guard of one Alchemy command: its arguments and the environment of `varlock run`. It
 * refuses `--env-file`: Alchemy reads `ALCHEMY_STAGE` from that file, and the guard does not, so
 * the file could name `prd` past the guard. Varlock gives the values of each stage instead. It
 * also refuses a command without exactly one `--stage <name>` (`stageOf`).
 */
export const guardCommand = (
  args: ReadonlyArray<string>,
  variables: NodeJS.ProcessEnv,
): Effect.Effect<void, DeployError> =>
  Arr.some(args, (arg) => arg === ENV_FILE_FLAG || Str.startsWith(`${ENV_FILE_FLAG}=`)(arg))
    ? Effect.fail(
        new DeployError({
          message: `${ENV_FILE_FLAG} is not allowed: the file can name a stage that the guard does not see. Use ISAGENTREADY_ENV and --stage.`,
        }),
      )
    : Effect.flatMap(stageOf(args), (stage) => guardStage(stage, variables["ISAGENTREADY_ENV"]));
