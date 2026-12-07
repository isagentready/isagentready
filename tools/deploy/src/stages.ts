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

/**
 * The stage of an Alchemy command, as the Alchemy CLI resolves it: `--stage <name>` or
 * `--stage=<name>`, then `ALCHEMY_STAGE`. Null when neither names a stage: Alchemy then uses
 * `live_$USER`, which is never the production stage.
 */
export const stageOf = (
  args: ReadonlyArray<string>,
  variables: NodeJS.ProcessEnv,
): string | null => {
  const fromFlag = Arr.findFirst(args, (arg, index) =>
    arg === STAGE_FLAG
      ? Option.fromNullishOr(args[index + 1])
      : Str.startsWith(`${STAGE_FLAG}=`)(arg)
        ? Option.some(Str.slice(STAGE_FLAG.length + 1)(arg))
        : Option.none(),
  );
  const stage = Option.getOrElse(fromFlag, () => variables["ALCHEMY_STAGE"] ?? "");
  return stage === "" ? null : stage;
};

/** Lets the command run, or refuses it when the stage and `ISAGENTREADY_ENV` do not match. */
export const guardStage = (
  stage: string | null,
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
        message: `ISAGENTREADY_ENV=production runs only on --stage ${PRODUCTION_STAGE}. The stage of this command is ${stage ?? "the default of Alchemy"}.`,
      }),
    );
  }
  return Effect.void;
};

const ENV_FILE_FLAG = "--env-file";

/**
 * The guard of one Alchemy command: its arguments and the environment of `varlock run`. It
 * refuses `--env-file`: Alchemy reads `ALCHEMY_STAGE` from that file, and the guard does not, so
 * the file could name `prd` past the guard. Varlock gives the values of each stage instead.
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
    : guardStage(stageOf(args, variables), variables["ISAGENTREADY_ENV"]);
