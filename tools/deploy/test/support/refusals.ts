/**
 * Each text that the deploy and destroy guards can print before Alchemy starts (public issues
 * #186, #187, #190 and #191). A refusal holds only fixed text and the position of an argument, so
 * no character of an argument can reach the output. The property tests compare each refusal with
 * this list. A new refusal text must go in this list, so a review sees that the text is fixed.
 */
import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

/** The flags that the guards know. A refusal can name one of these, and no other flag. */
const KNOWN_FLAGS = [
  "--dry-run",
  "--force",
  "--yes",
  "-y",
  "--adopt",
  "--detailed",
  "--detect-drift",
  "--help",
  "-h",
  "--stage",
  "--profile",
  "--config",
  "-c",
  "--include",
  "--exclude",
  "--env-file",
  "--env-file-if-exists",
] as const;

/** The value flags as a refusal names them when a value is missing. */
const VALUE_FLAGS = ["--stage", "--profile", "--config", "-c", "--include", "--exclude"];

/** The script name, the reason and the boolean flags of each command, as the refusal names them. */
const COMMANDS = [
  {
    script: "stack-deploy",
    reason:
      "The check after the deploy must read the config and the profile of Alchemy with certainty.",
    booleanFlags: [
      "--dry-run",
      "--force",
      "--yes",
      "-y",
      "--adopt",
      "--detailed",
      "--detect-drift",
      "--help",
      "-h",
    ],
    canonicalFlags: [
      "--dry-run",
      "--force",
      "--yes",
      "--adopt",
      "--detailed",
      "--detect-drift",
      "--help",
    ],
  },
  {
    script: "stack-destroy",
    reason:
      "The guard reads each argument as Alchemy does, so that Alchemy prints no argument in an error.",
    booleanFlags: ["--dry-run", "--yes", "-y", "--help", "-h"],
    canonicalFlags: ["--dry-run", "--yes", "--help"],
  },
];

/** The refusals of the argument check of one command (`commandTarget` in `check.ts`). */
const commandRefusals = (command: (typeof COMMANDS)[number]): ReadonlyArray<string> => {
  const refusal = (reason: string): string =>
    `${command.script} does not accept ${reason} ${command.reason} Use --config <file>, --config=<file>, -c <file>, the config as the first argument or the config after --, and the flags ${Arr.join([...command.booleanFlags, ...VALUE_FLAGS], ", ")}.`;
  return [
    refusal("argument N: argument N is a flag that the check does not know."),
    refusal("argument N: argument N is a value without a flag."),
    refusal('"--help" more than once.'),
    refusal('"--detect-drift" with "--include" or "--exclude": Alchemy refuses this combination.'),
    refusal(`a command without --stage: ${command.script} needs --stage <name>.`),
    refusal(
      'an invalid "--stage" value: a stage name must match ^[a-z0-9][-_a-z0-9]*$ (case-insensitive).',
    ),
    ...Arr.map(VALUE_FLAGS, (flag) =>
      refusal(`"${flag}" without a value: "${flag}" needs a value.`),
    ),
    ...Arr.map(
      [...command.canonicalFlags, "--stage", "--profile", "--config", "--include", "--exclude"],
      (flag) => refusal(`"${flag}" more than once.`),
    ),
  ];
};

/** The texts of a refusal, with `argument N` for the position of an argument. */
const ALLOWED: ReadonlySet<string> = new Set([
  "The command needs --stage <name>. Without it, Alchemy reads ALCHEMY_STAGE from the environment or from .env, or uses the user name, and the guard cannot read each of these with certainty.",
  'The command names "--stage" more than once. Name the stage one time.',
  '"--stage" needs a value: name the stage, for example --stage pr-12.',
  "The stage prd runs only with ISAGENTREADY_ENV=production. Set it, or name another stage.",
  "ISAGENTREADY_ENV=production runs only on --stage prd. The stage of this command is another stage.",
  "--env-file and --env-file-if-exists are not allowed: the file can name a stage that the guard does not see. Use ISAGENTREADY_ENV and --stage.",
  "ChildProcess.spawn failed (NotFound). The entry does not print the details, because they can hold an argument.",
  ...Arr.flatMap(COMMANDS, commandRefusals),
]);

/** Whether `text` is one of the fixed refusal texts. Each position of an argument counts as `N`. */
export const isFixedRefusal = (text: string): boolean =>
  ALLOWED.has(Str.replace(/argument \d+/g, "argument N")(text));

/** The parts of one generated argument. `kind` selects how the test joins them. */
export const ArgumentPart = Schema.Struct({
  kind: Schema.Literals(["flag", "joined", "short", "long", "value", "stage", "separator"]),
  flag: Schema.Literals(KNOWN_FLAGS),
  separator: Schema.Literals(["", "=", " ", "\t", ":", "\n", "\u0000", "\u001b["]),
  payload: Schema.String,
  stage: Schema.Literals(["pr-12", "prd", "x"]),
});

/** One argument from its generated parts. Many forms put the payload next to a known flag. */
export const argumentOf = (part: typeof ArgumentPart.Type): string => {
  switch (part.kind) {
    case "flag":
      return part.flag;
    case "joined":
      return `${part.flag}${part.separator}${part.payload}`;
    case "short":
      return `-${part.payload}`;
    case "long":
      return `--${part.payload}`;
    case "value":
      return part.payload;
    case "stage":
      return part.stage;
    case "separator":
      return "--";
  }
};
