/**
 * The decisions of the check after a deploy (`verify.ts`, issue #242). The API Worker loads its
 * init with a dynamic import (PR #241). An error in a module of the init therefore shows on the
 * first event, not at the upload, and Cloudflare accepts the version. The deploy tool checks two
 * things after `alchemy deploy`:
 *
 * 1. The shipped API bundle loads the init chunk (`ApiRuntime-*.js`) only with a dynamic import.
 *    A bundler option that inlines dynamic imports would put the init back into the start.
 * 2. `/health/detailed` of the Website Worker gives 200 `{"status":"ok"}`. The route calls the
 *    API Worker, so the request runs the init.
 *
 * The functions read no file and start no process, so the tests give them each case.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { flagsOf, operandsOf } from "./arguments.ts";
import type { Parse } from "./parser.ts";
import { DeployError } from "./plan.ts";

/** The name of the stack in `alchemy.run.ts`. */
const STACK = "isagentready";

/** The id of the API Worker resource in `alchemy.run.ts`. */
const API_RESOURCE = "Api";

/**
 * The names that the entry module of the API bundle can have: the build of
 * `apps/api/src/worker.ts` with each JavaScript module extension.
 */
export const ENTRY_NAMES: ReadonlyArray<string> = ["worker.js", "worker.mjs", "worker.cjs"];

/** Whether a file of a bundle folder is a JavaScript module. */
export const isModuleFile = (name: string): boolean => /\.[cm]?js$/.test(name);

/** The prefix of the chunk that holds the init (`apps/api/src/ApiRuntime.ts`). */
const INIT_CHUNK_PREFIX = "ApiRuntime-";

/** One JavaScript file of a bundle folder. */
export interface BundleFile {
  readonly name: string;
  readonly source: string;
}

/** The stage and the Alchemy profile of a deploy. The check after it uses the same two. */
export interface DeployTarget {
  readonly stage: string;
  /** The value of `--profile`, or null: then Alchemy uses `ALCHEMY_PROFILE` or `default`. */
  readonly profile: string | null;
  /** The Alchemy config of the deploy, or null: then Alchemy uses `alchemy.run.ts`. */
  readonly config: string | null;
}

/** The flags of `alchemy deploy` without a value that the tool accepts. */
const BOOLEAN_FLAGS: ReadonlyArray<string> = [
  "--dry-run",
  "--force",
  "--yes",
  "-y",
  "--adopt",
  "--detailed",
  "--detect-drift",
  "--help",
  "-h",
];

/** The flags of `alchemy deploy` with a value that the tool accepts, as `<flag> <value>`. */
const VALUE_FLAGS: ReadonlyArray<string> = [
  "--stage",
  "--profile",
  "--config",
  "-c",
  "--include",
  "--exclude",
];

/** The value flags that the tool also accepts as `<flag>=<value>`: the long names only. */
const LONG_VALUE_FLAGS = Arr.filter(VALUE_FLAGS, Str.startsWith("--"));

const unsupported = (message: string): Effect.Effect<never, DeployError> =>
  Effect.fail(
    new DeployError({
      message: `pnpm stack:deploy does not accept ${message} The check after the deploy must read the config and the profile of Alchemy with certainty. Use --config <file>, --config=<file>, -c <file>, the config as the first argument or the config after --, and the flags ${Arr.join(BOOLEAN_FLAGS, ", ")}, ${Arr.join(VALUE_FLAGS, ", ")}.`,
    }),
  );

/** The value flags that Alchemy accepts more than once. Each other flag must be unique. */
const REPEATABLE_FLAGS: ReadonlyArray<string> = ["--include", "--exclude"];

/** One value flag of the command with its value. `-c` and the positional config are `--config`. */
interface Selection {
  readonly flag: string;
  readonly value: string;
}

/** What one argument gives, and how many arguments after it are its value. */
interface Reading {
  readonly selection: Option.Option<Selection>;
  readonly extra: number;
}

const select = (flag: string, value: string, extra: number): Effect.Effect<Reading, DeployError> =>
  value === "" || (extra === 1 && Str.startsWith("-")(value))
    ? unsupported(`"${flag}" without a value: "${flag}" needs a value.`)
    : Effect.succeed({
        selection: Option.some({ flag: flag === "-c" ? "--config" : flag, value }),
        extra,
      });

/**
 * Reads the argument at `index`, or refuses it when the tool cannot read it with certainty. A
 * refusal names the flag, never a value: a refused argument can hold a secret.
 */
const readArgument = (
  args: ReadonlyArray<string>,
  index: number,
): Effect.Effect<Reading, DeployError> => {
  const arg = args[index] ?? "";
  if (Arr.contains(BOOLEAN_FLAGS, arg)) {
    return Effect.succeed({ selection: Option.none(), extra: 0 });
  }
  if (Arr.contains(VALUE_FLAGS, arg)) {
    return select(arg, args[index + 1] ?? "", 1);
  }
  const long = Arr.findFirst(LONG_VALUE_FLAGS, (flag) => Str.startsWith(`${flag}=`)(arg));
  if (Option.isSome(long)) {
    return select(long.value, Str.slice(long.value.length + 1)(arg), 0);
  }
  if (Str.startsWith("-")(arg)) {
    return unsupported(`the flag "${Str.split("=")(arg)[0] ?? arg}".`);
  }
  return index === 0
    ? select("--config", arg, 0)
    : unsupported(`argument ${index + 1}: argument ${index + 1} is a value without a flag.`);
};

/**
 * The target of `alchemy deploy`. The tool reads only the argument forms that it reads exactly as
 * the Alchemy CLI does, and refuses each other form before the deploy starts. Another reading
 * than that of Alchemy would check the stack of another stage, config or profile.
 *
 * - A flag of `BOOLEAN_FLAGS`, or a flag of `VALUE_FLAGS` with its value as the next argument.
 * - A long value flag as `<flag>=<value>`.
 * - The config as the first argument.
 * - The config after the first `--`. Alchemy reads each argument after `--` as an operand, also
 *   an argument that starts with `-`, and takes the operand as the config path.
 * - Each value flag once, except `REPEATABLE_FLAGS`. One config at most: as a flag, as the first
 *   argument or after `--`.
 * - `--stage` is required. Without it, Alchemy reads `ALCHEMY_STAGE` from the environment or
 *   from `.env`, or uses the user name, and the tool cannot read each of these with certainty.
 */
export const deployTarget = (
  args: ReadonlyArray<string>,
): Effect.Effect<DeployTarget, DeployError> =>
  Effect.gen(function* () {
    const flags = flagsOf(args);
    const selections: Array<Selection> = [];
    for (let index = 0; index < flags.length; index += 1) {
      const reading = yield* readArgument(flags, index);
      if (Option.isSome(reading.selection)) {
        selections.push(reading.selection.value);
      }
      index += reading.extra;
    }
    for (const operand of operandsOf(args)) {
      const reading = yield* select("--config", operand, 0);
      selections.push(...Option.toArray(reading.selection));
    }
    const valueOf = (flag: string): Effect.Effect<string | null, DeployError> => {
      const values = Arr.filter(selections, (selection) => selection.flag === flag);
      return values.length > 1 && !Arr.contains(REPEATABLE_FLAGS, flag)
        ? unsupported(`"${flag}" more than once.`)
        : Effect.succeed(values[0]?.value ?? null);
    };
    const stage = yield* valueOf("--stage");
    const profile = yield* valueOf("--profile");
    const config = yield* valueOf("--config");
    if (stage === null) {
      return yield* unsupported(
        "a deploy without --stage: pnpm stack:deploy needs --stage <name>.",
      );
    }
    return { stage, profile, config };
  });

/**
 * The arguments of `alchemy state read` for the stack outputs of a target. The config selects the
 * state store, so the read uses the config and the profile of the deploy. Each value goes in the
 * `<flag>=<value>` form: a value that starts with `-` is then not a flag.
 */
export const outputReadArgs = (target: DeployTarget): ReadonlyArray<string> => [
  "state",
  "read",
  `${STACK}/${target.stage}/output`,
  ...(target.profile === null ? [] : [`--profile=${target.profile}`]),
  ...(target.config === null ? [] : [`--config=${target.config}`]),
];

/**
 * The folder where `alchemy deploy` writes the API bundle that it uploads. Alchemy clears the
 * folder before each build (`outputDirectory` in `alchemy/src/Bundle/Bundle.ts`).
 */
export const apiBundleDirectory = (stage: string): string =>
  `.alchemy/bundles/${STACK}-${stage}-${API_RESOURCE}`;

const refuse = (message: string): Effect.Effect<never, DeployError> =>
  Effect.fail(new DeployError({ message: `API bundle check: ${message}` }));

/** The sibling modules (`./<name>`) that one module imports, from its parsed module record. */
interface ModuleImports {
  /** Each `import ... from`, side-effect `import` and `export ... from`. */
  readonly static: ReadonlyArray<string>;
  /** Each `import()` whose argument is a literal without substitutions. */
  readonly dynamic: ReadonlyArray<string>;
}

const siblingOf = (request: string): Option.Option<string> =>
  Str.startsWith("./")(request) ? Option.some(Str.slice(2)(request)) : Option.none();

/**
 * The value of an `import()` argument, when it is a string literal or a template literal without
 * a substitution. The oxc parser decodes the escapes.
 */
const literalOf = (parse: Parse, text: string): Option.Option<string> => {
  const statement = parse("argument.js", `${text};`).program.body[0];
  if (statement?.type !== "ExpressionStatement") {
    return Option.none();
  }
  const expression = statement.expression;
  if (expression.type === "Literal" && typeof expression.value === "string") {
    return Option.some(expression.value);
  }
  return expression.type === "TemplateLiteral" && Arr.isArrayEmpty(expression.expressions)
    ? Option.fromNullishOr(expression.quasis[0]?.value.cooked)
    : Option.none();
};

/**
 * The imports of a module. The oxc parser reads the module record, so text in a string or a
 * comment is not an import.
 */
const importsOf = (
  parse: Parse,
  name: string,
  source: string,
): Effect.Effect<ModuleImports, DeployError> => {
  const parsed = parse(name, source, { sourceType: "module" });
  if (!Arr.isArrayEmpty(parsed.errors)) {
    return refuse(`cannot parse ${name}: ${parsed.errors[0]?.message ?? "unknown error"}.`);
  }
  const record = parsed.module;
  const requests = [
    ...Arr.map(record.staticImports, (entry) => entry.moduleRequest.value),
    ...Arr.flatMap(record.staticExports, (entry) =>
      Arr.getSomes(
        Arr.map(entry.entries, (item) => Option.fromNullishOr(item.moduleRequest?.value)),
      ),
    ),
  ];
  return Effect.succeed({
    static: Arr.getSomes(Arr.map(requests, siblingOf)),
    dynamic: Arr.getSomes(
      Arr.map(record.dynamicImports, (entry) =>
        Option.flatMap(
          literalOf(parse, Str.slice(entry.moduleRequest.start, entry.moduleRequest.end)(source)),
          siblingOf,
        ),
      ),
    ),
  });
};

/**
 * The modules that the start evaluates, with their imports: the entry and each module that it
 * imports statically.
 */
const startModules = (
  parse: Parse,
  entry: string,
  files: ReadonlyMap<string, string>,
): Effect.Effect<ReadonlyMap<string, ModuleImports>, DeployError> =>
  Effect.gen(function* () {
    const seen = new Map<string, ModuleImports>();
    const pending = [entry];
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
      const source = files.get(name);
      if (seen.has(name) || source === undefined) {
        continue;
      }
      const imports = yield* importsOf(parse, name, source);
      seen.set(name, imports);
      pending.push(...imports.static);
    }
    return seen;
  });

/**
 * Accepts the API bundle only when the start evaluates no init chunk and loads one with a dynamic
 * import. `parse` comes from `loadParser` (`parser.ts`).
 */
export const checkApiBundle = (
  bundle: ReadonlyArray<BundleFile>,
  parse: Parse,
): Effect.Effect<void, DeployError> => {
  const files = new Map(
    Arr.map(bundle, (file): readonly [string, string] => [file.name, file.source]),
  );
  const entry = Arr.findFirst(ENTRY_NAMES, (name) => files.has(name));
  if (Option.isNone(entry)) {
    return refuse(`the bundle has no ${Arr.join(ENTRY_NAMES, ", ")}.`);
  }
  const initChunks = Arr.filter(
    Array.from(files.keys()),
    (name) => Str.startsWith(INIT_CHUNK_PREFIX)(name) && isModuleFile(name),
  );
  if (Arr.isReadonlyArrayEmpty(initChunks)) {
    return refuse(
      `the bundle has no init chunk (${INIT_CHUNK_PREFIX}*.js). The bundler put the init into the start of the API Worker.`,
    );
  }
  return Effect.gen(function* () {
    const start = yield* startModules(parse, entry.value, files);
    const staticInit = Arr.findFirst(initChunks, (chunk) => start.has(chunk));
    if (Option.isSome(staticInit)) {
      return yield* refuse(
        `The start of the API Worker loads ${staticInit.value} with a static import. Load apps/api/src/ApiRuntime.ts only with import().`,
      );
    }
    const loaded = Arr.flatMap(Array.from(start.values()), (imports) => imports.dynamic);
    if (!Arr.some(initChunks, (chunk) => Arr.contains(loaded, chunk))) {
      return yield* refuse(
        `the start of the API Worker loads no init chunk with a dynamic import.`,
      );
    }
  });
};

const HealthBody = Schema.Struct({ status: Schema.String });

/** Whether an answer of `/health/detailed` says that the API Worker runs. */
export const healthIsOk = (status: number, body: string): boolean =>
  status === 200 &&
  Option.match(Schema.decodeOption(Schema.fromJsonString(HealthBody))(body), {
    onNone: () => false,
    onSome: (health) => health.status === "ok",
  });

const StackOutputs = Schema.Struct({
  websiteUrl: Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/)),
});

/**
 * The JSON part of the output of `alchemy state read`: the text from the first line that starts
 * with `{`. The Alchemy CLI prints its log lines, for example a version notice, on stdout too.
 */
const jsonPart = (output: string): string =>
  Option.match(Str.search(/^\{/m)(output), {
    onNone: () => output,
    onSome: (start) => Str.slice(start)(output),
  });

/** The URL of the Website Worker from the output of `alchemy state read <stack>/<stage>/output`. */
export const websiteUrl = (output: string): Effect.Effect<string, DeployError> =>
  Schema.decodeEffect(Schema.fromJsonString(StackOutputs))(jsonPart(output)).pipe(
    Effect.map((outputs) => outputs.websiteUrl),
    Effect.mapError(
      () =>
        new DeployError({
          message:
            "The stack outputs have no websiteUrl. The deploy ran, but the tool cannot check /health/detailed.",
        }),
    ),
  );
