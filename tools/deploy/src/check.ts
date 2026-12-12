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
import type * as OxcParser from "oxc-parser";
import { flagsOf, operandsOf } from "./arguments.ts";
import type { Parse } from "./parser.ts";
import { DeployError } from "./plan.ts";

/** The name of the stack in `alchemy.run.ts`. */
export const DEFAULT_STACK = "isagentready";

/** The id of the API Worker resource in `alchemy.run.ts`. */
const API_RESOURCE = "Api";

/** The module specifiers from which Alchemy exports `Stack`. */
const ALCHEMY_SPECIFIERS = new Set(["alchemy", "alchemy/Stack"]);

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

/** The stage, profile and config of a deploy. The check after it uses the same values. */
export interface DeployTarget {
  readonly stage: string;
  /** The value of `--profile`, or null: then Alchemy uses `ALCHEMY_PROFILE` or `default`. */
  readonly profile: string | null;
  /** The Alchemy config of the deploy, or null: then Alchemy uses `alchemy.run.ts`. */
  readonly config: string | null;
}

/** A deploy target whose stack name is known with certainty before Alchemy starts. */
export interface ResolvedTarget extends DeployTarget {
  readonly stack: string;
}

/** The commands that the tool checks before Alchemy starts. */
type Command = "deploy" | "destroy";

/**
 * The flags that the tool accepts for one command, and the text of its refusal. Alchemy prints an
 * unknown flag in its own error, so the tool refuses each flag that this table does not hold
 * (`alchemy deploy --help`, `alchemy destroy --help`). A value flag takes its value as the next
 * argument, or after `=` for a long name. `alchemy destroy` lists `--include` and `--exclude`, but
 * refuses them (`validateSelectionOptions` in `alchemy/src/Cli/commands/flags.ts`), so the
 * destroy table does not hold them.
 */
const COMMANDS: Readonly<
  Record<
    Command,
    {
      readonly script: string;
      readonly reason: string;
      readonly booleanFlags: ReadonlyArray<string>;
      readonly valueFlags: ReadonlyArray<string>;
    }
  >
> = {
  deploy: {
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
    valueFlags: ["--stage", "--profile", "--config", "-c", "--include", "--exclude"],
  },
  destroy: {
    script: "stack-destroy",
    reason:
      "The guard reads each argument as Alchemy does, so that Alchemy prints no argument in an error.",
    booleanFlags: ["--dry-run", "--yes", "-y", "--no-input", "--help", "-h"],
    valueFlags: ["--stage", "--profile", "--config", "-c"],
  },
};

const unsupported =
  (command: Command) =>
  (message: string): Effect.Effect<never, DeployError> =>
    Effect.fail(
      new DeployError({
        message: `${COMMANDS[command].script} does not accept ${message} ${COMMANDS[command].reason} Use --config <file>, --config=<file>, -c <file>, the config as the first argument or the config after --, and the flags ${Arr.join([...COMMANDS[command].booleanFlags, ...COMMANDS[command].valueFlags], ", ")}.`,
      }),
    );

/** The value flags that Alchemy accepts more than once. Each other flag must be unique. */
const REPEATABLE_FLAGS: ReadonlyArray<string> = ["--include", "--exclude"];

/** Short flag aliases mapped to their canonical long names in the Alchemy CLI. */
const FLAG_ALIASES: Readonly<Record<string, string>> = {
  "-c": "--config",
  "-h": "--help",
  "-y": "--yes",
};

const canonicalFlag = (flag: string): string => FLAG_ALIASES[flag] ?? flag;

/**
 * The stage name pattern of the Alchemy CLI (`alchemy/src/Cli/commands/flags.ts`).
 * Equivalent to `/^[a-z0-9]+([-_a-z0-9]+)*$/i` without nested quantifiers.
 */
const STAGE_NAME_PATTERN = /^[a-z0-9][-_a-z0-9]*$/i;

/**
 * One flag of the command. Short aliases and the positional config use their canonical long name.
 * `value` is null for a boolean flag.
 */
interface Selection {
  readonly flag: string;
  readonly value: string | null;
}

/** What one argument gives, and how many arguments after it are its value. */
interface Reading {
  readonly selection: Selection;
  readonly extra: number;
}

const select = (
  command: Command,
  flag: string,
  value: string,
  extra: number,
): Effect.Effect<Reading, DeployError> =>
  value === "" || (extra === 1 && Str.startsWith("-")(value))
    ? unsupported(command)(`"${flag}" without a value: "${flag}" needs a value.`)
    : Effect.succeed({
        selection: { flag: canonicalFlag(flag), value },
        extra,
      });

/**
 * Reads the argument at `index`, or refuses it when the tool cannot read it with certainty. A
 * refusal holds only fixed text: a known flag name or the position of the argument. It holds no
 * character of an argument, because an argument can hold a secret, a control character, or a
 * value that is joined to a flag name (public issues #190 and #191).
 */
const readArgument = (
  command: Command,
  args: ReadonlyArray<string>,
  index: number,
): Effect.Effect<Reading, DeployError> => {
  const arg = args[index] ?? "";
  if (Arr.contains(COMMANDS[command].booleanFlags, arg)) {
    return Effect.succeed({ selection: { flag: canonicalFlag(arg), value: null }, extra: 0 });
  }
  if (Arr.contains(COMMANDS[command].valueFlags, arg)) {
    return select(command, arg, args[index + 1] ?? "", 1);
  }
  const long = Arr.findFirst(
    Arr.filter(COMMANDS[command].valueFlags, Str.startsWith("--")),
    (flag) => Str.startsWith(`${flag}=`)(arg),
  );
  if (Option.isSome(long)) {
    return select(command, long.value, Str.slice(long.value.length + 1)(arg), 0);
  }
  if (Str.startsWith("-")(arg)) {
    return unsupported(command)(
      `argument ${index + 1}: argument ${index + 1} is a flag that the check does not know.`,
    );
  }
  return index === 0
    ? select(command, "--config", arg, 0)
    : unsupported(command)(
        `argument ${index + 1}: argument ${index + 1} is a value without a flag.`,
      );
};

/** The first non-repeatable flag that appears more than once, or none. */
const duplicateFlag = (
  selections: ReadonlyArray<Selection>,
  isHelp: boolean,
): Option.Option<string> => {
  const seen = new Set<string>();
  for (const selection of selections) {
    const checkDuplicate =
      !Arr.contains(REPEATABLE_FLAGS, selection.flag) && (!isHelp || selection.value !== null);
    if (checkDuplicate && seen.has(selection.flag)) {
      return Option.some(selection.flag);
    }
    seen.add(selection.flag);
  }
  return Option.none();
};

/**
 * Whether the command combines `--detect-drift` with `--include` or `--exclude`. Alchemy refuses
 * this combination (`validateSelectionOptions` in `alchemy/src/Cli/commands/flags.ts`).
 */
const filtersDriftDetection = (selections: ReadonlyArray<Selection>): boolean => {
  const flags = new Set(Arr.map(selections, (selection) => selection.flag));
  return flags.has("--detect-drift") && (flags.has("--include") || flags.has("--exclude"));
};

const selectionValue = (selections: ReadonlyArray<Selection>, flag: string): string | null =>
  Option.getOrNull(
    Option.flatMap(
      Arr.findFirst(selections, (selection) => selection.flag === flag),
      (selection) => Option.fromNullishOr(selection.value),
    ),
  );

/** The selections of all arguments: the flags first, then each operand after `--` as the config. */
const readSelections = (
  command: Command,
  args: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<Selection>, DeployError> =>
  Effect.gen(function* () {
    const flags = flagsOf(args);
    const selections: Array<Selection> = [];
    for (let index = 0; index < flags.length; index += 1) {
      const reading = yield* readArgument(command, flags, index);
      selections.push(reading.selection);
      index += reading.extra;
    }
    for (const operand of operandsOf(args)) {
      const reading = yield* select(command, "--config", operand, 0);
      selections.push(reading.selection);
    }
    return selections;
  });

/**
 * The target of `alchemy deploy` or `alchemy destroy`. The tool reads only the argument forms that it reads exactly as
 * the Alchemy CLI does, and refuses each other form before the deploy starts. Another reading
 * than that of Alchemy would check the stack of another stage, config or profile.
 *
 * - A boolean flag of `COMMANDS`, or a value flag of `COMMANDS` with its value as the next argument.
 * - A long value flag as `<flag>=<value>`.
 * - The config as the first argument.
 * - The config after the first `--`. Alchemy reads each argument after `--` as an operand, also
 *   an argument that starts with `-`, and takes the operand as the config path.
 * - Each flag once, including boolean flags and short aliases, except `REPEATABLE_FLAGS`. One
 *   config at most: as a flag, as the first argument or after `--`.
 * - No `--detect-drift` with `--include` or `--exclude`. Alchemy refuses this combination in
 *   `validateSelectionOptions`, so the tool refuses it before the inventory upload runs.
 * - `--stage` is required and must match `STAGE_NAME_PATTERN`. Without it, Alchemy reads
 *   `ALCHEMY_STAGE` from the environment or from `.env`, or uses the user name, and the tool
 *   cannot read each of these with certainty.
 * - A single `--help` or `-h` prints help in Alchemy before local flags validate, so it bypasses
 *   other boolean duplicates and the stage pattern while still refusing duplicate help flags.
 */
export const commandTarget = (
  command: Command,
  args: ReadonlyArray<string>,
): Effect.Effect<DeployTarget, DeployError> =>
  Effect.gen(function* () {
    const refuseArgument = unsupported(command);
    const selections = yield* readSelections(command, args);
    const helpCount = Arr.filter(selections, (selection) => selection.flag === "--help").length;
    if (helpCount > 1) {
      return yield* refuseArgument('"--help" more than once.');
    }
    const isHelp = helpCount === 1;
    const duplicate = duplicateFlag(selections, isHelp);
    if (Option.isSome(duplicate)) {
      return yield* refuseArgument(`"${duplicate.value}" more than once.`);
    }
    if (!isHelp && filtersDriftDetection(selections)) {
      return yield* refuseArgument(
        '"--detect-drift" with "--include" or "--exclude": Alchemy refuses this combination.',
      );
    }
    const stage = selectionValue(selections, "--stage");
    const profile = selectionValue(selections, "--profile");
    const config = selectionValue(selections, "--config");
    if (stage === null) {
      return yield* refuseArgument(
        `a command without --stage: ${COMMANDS[command].script} needs --stage <name>.`,
      );
    }
    if (!isHelp && !STAGE_NAME_PATTERN.test(stage)) {
      return yield* refuseArgument(
        'an invalid "--stage" value: a stage name must match ^[a-z0-9][-_a-z0-9]*$ (case-insensitive).',
      );
    }
    return { stage, profile, config };
  });

/** The target of `alchemy deploy` (`commandTarget`). */
export const deployTarget = (
  args: ReadonlyArray<string>,
): Effect.Effect<DeployTarget, DeployError> => commandTarget("deploy", args);

/**
 * The arguments of `alchemy state read` for the stack outputs of a target. The config selects the
 * state store, so the read uses the config and the profile of the deploy. Each value goes in the
 * `<flag>=<value>` form: a value that starts with `-` is then not a flag.
 */
export const outputReadArgs = (target: ResolvedTarget): ReadonlyArray<string> => [
  "state",
  "read",
  `${target.stack}/${target.stage}/output`,
  ...(target.profile === null ? [] : [`--profile=${target.profile}`]),
  ...(target.config === null ? [] : [`--config=${target.config}`]),
];

/**
 * The folder where `alchemy deploy` writes the API bundle that it uploads. Alchemy clears the
 * folder before each build (`outputDirectory` in `alchemy/src/Bundle/Bundle.ts`).
 */
export const apiBundleDirectory = (target: Pick<ResolvedTarget, "stack" | "stage">): string =>
  `.alchemy/bundles/${target.stack}-${target.stage}-${API_RESOURCE}`;

const isValidStackName = (name: string): boolean =>
  name !== "" &&
  name !== "." &&
  name !== ".." &&
  !Str.includes("/")(name) &&
  !Str.includes("\\")(name) &&
  !Str.startsWith("-")(name);

/** The string value of a string literal or a template literal without substitutions. */
const stringLiteralOf = (expression: OxcParser.Expression): Option.Option<string> => {
  if (expression.type === "Literal" && typeof expression.value === "string") {
    return Option.some(expression.value);
  }
  return expression.type === "TemplateLiteral" && Arr.isArrayEmpty(expression.expressions)
    ? Option.fromNullishOr(expression.quasis[0]?.value.cooked)
    : Option.none();
};

const unwrapExpression = (expression: OxcParser.Expression): OxcParser.Expression => {
  let current = expression;
  for (;;) {
    if (
      current.type === "ParenthesizedExpression" ||
      current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSInstantiationExpression"
    ) {
      current = current.expression;
    } else {
      return current;
    }
  }
};

const resolveExpression = (
  expression: OxcParser.Expression,
  bindings: ReadonlyMap<string, OxcParser.Expression>,
): OxcParser.Expression => {
  let current = unwrapExpression(expression);
  const seen = new Set<string>();
  while (current.type === "Identifier" && !seen.has(current.name)) {
    const next = bindings.get(current.name);
    if (next === undefined) {
      break;
    }
    seen.add(current.name);
    current = unwrapExpression(next);
  }
  return current;
};

const moduleExportName = (name: OxcParser.ModuleExportName): string =>
  name.type === "Identifier" ? name.name : name.value;

interface AlchemyImports {
  readonly namespaces: ReadonlySet<string>;
  readonly stackFunctions: ReadonlySet<string>;
}

const alchemyImportSpecifiers = (
  statement: OxcParser.Statement,
): ReadonlyArray<OxcParser.ImportDeclarationSpecifier> =>
  statement.type === "ImportDeclaration" &&
  statement.importKind !== "type" &&
  ALCHEMY_SPECIFIERS.has(statement.source.value)
    ? statement.specifiers
    : [];

const collectAlchemyImports = (statements: ReadonlyArray<OxcParser.Statement>): AlchemyImports => {
  const namespaces = new Set<string>();
  const stackFunctions = new Set<string>();
  for (const specifier of Arr.flatMap(statements, alchemyImportSpecifiers)) {
    if (specifier.type === "ImportNamespaceSpecifier") {
      namespaces.add(specifier.local.name);
    } else if (
      specifier.type === "ImportSpecifier" &&
      specifier.importKind !== "type" &&
      moduleExportName(specifier.imported) === "Stack"
    ) {
      stackFunctions.add(specifier.local.name);
    }
  }
  return { namespaces, stackFunctions };
};

const collectConstBindings = (
  statements: ReadonlyArray<OxcParser.Statement>,
): ReadonlyMap<string, OxcParser.Expression> => {
  const bindings = new Map<string, OxcParser.Expression>();
  for (const statement of statements) {
    if (statement.type !== "VariableDeclaration" || statement.kind !== "const") {
      continue;
    }
    for (const declarator of statement.declarations) {
      if (declarator.id.type === "Identifier" && declarator.init !== null) {
        bindings.set(declarator.id.name, declarator.init);
      }
    }
  }
  return bindings;
};

const defaultExportFromStatement = (
  statement: OxcParser.Statement,
): Option.Option<OxcParser.Expression> => {
  if (statement.type === "ExportDefaultDeclaration") {
    const declaration = statement.declaration;
    return declaration.type !== "FunctionDeclaration" &&
      declaration.type !== "ClassDeclaration" &&
      declaration.type !== "TSInterfaceDeclaration"
      ? Option.some(declaration)
      : Option.none();
  }
  if (
    statement.type !== "ExportNamedDeclaration" ||
    statement.exportKind === "type" ||
    statement.source !== null
  ) {
    return Option.none();
  }
  const found = Arr.findFirst(
    statement.specifiers,
    (specifier) =>
      specifier.exportKind !== "type" &&
      moduleExportName(specifier.exported) === "default" &&
      specifier.local.type === "Identifier",
  );
  return Option.flatMap(found, (specifier) =>
    specifier.local.type === "Identifier" ? Option.some(specifier.local) : Option.none(),
  );
};

const defaultExportOf = (
  statements: ReadonlyArray<OxcParser.Statement>,
): Option.Option<OxcParser.Expression> =>
  Arr.last(Arr.getSomes(Arr.map(statements, defaultExportFromStatement)));

const isStackCallee = (callee: OxcParser.Expression, imports: AlchemyImports): boolean => {
  if (callee.type === "Identifier") {
    return imports.stackFunctions.has(callee.name);
  }
  if (callee.type !== "MemberExpression") {
    return false;
  }
  const object = unwrapExpression(callee.object);
  if (object.type !== "Identifier" || !imports.namespaces.has(object.name)) {
    return false;
  }
  if (!callee.computed) {
    return callee.property.type === "Identifier" && callee.property.name === "Stack";
  }
  return Option.getOrUndefined(stringLiteralOf(unwrapExpression(callee.property))) === "Stack";
};

const callsAlchemyStack = (call: OxcParser.CallExpression, imports: AlchemyImports): boolean => {
  const callee = unwrapExpression(call.callee);
  return (
    isStackCallee(callee, imports) ||
    (callee.type === "CallExpression" &&
      Arr.isArrayEmpty(callee.arguments) &&
      isStackCallee(unwrapExpression(callee.callee), imports))
  );
};

const propertyName = (property: {
  readonly computed: boolean;
  readonly key: OxcParser.PropertyKey;
}): Option.Option<string> => {
  if (property.key.type === "PrivateIdentifier") {
    return Option.none();
  }
  if (!property.computed) {
    return property.key.type === "Identifier"
      ? Option.some(property.key.name)
      : stringLiteralOf(property.key);
  }
  return stringLiteralOf(unwrapExpression(property.key));
};

/** The public option keys of `Alchemy.Stack` (`StackProps`). Other keys can override stack identity. */
const ALLOWED_STACK_OPTION_KEYS = new Set(["providers", "state", "secrets"]);

const optionsCanOverrideName = (argument: OxcParser.Argument | undefined): boolean => {
  if (argument === undefined || argument.type === "SpreadElement") {
    return true;
  }
  // Inline object literals only: a `const` object binding can be mutated before `Stack(...)`.
  const options = unwrapExpression(argument);
  if (options.type !== "ObjectExpression") {
    return true;
  }
  return Arr.some(options.properties, (entry) => {
    if (entry.type !== "Property" || entry.kind !== "init") {
      return true;
    }
    const key = propertyName(entry);
    return Option.isNone(key) || !ALLOWED_STACK_OPTION_KEYS.has(key.value);
  });
};

/**
 * Reads the stack name declared by the default export of an Alchemy config file, or refuses it
 * when the tool cannot read the name with certainty before Alchemy starts. A refusal holds only
 * fixed text: no character of the file, of the path or of a parser diagnostic (issue #198).
 */
export const stackNameOf = (
  configPath: string,
  source: string,
  parse: Parse,
): Effect.Effect<string, DeployError> => {
  const refuseConfig = (reason: string): Effect.Effect<never, DeployError> =>
    Effect.fail(
      new DeployError({
        message: `stack-deploy cannot read the stack name from the Alchemy config: ${reason} Export Alchemy.Stack("<name>", { ... }, ...) or Stack("<name>", { ... }, ...) as the default export with a literal stack name and plain options.`,
      }),
    );
  const parsed = parse(configPath, source, { sourceType: "module" });
  if (!Arr.isArrayEmpty(parsed.errors)) {
    // A diagnostic of the parser can quote text from the file, so the refusal holds none.
    return refuseConfig("cannot parse the file.");
  }
  const statements = parsed.program.body;
  const defaultExport = defaultExportOf(statements);
  if (Option.isNone(defaultExport)) {
    return refuseConfig("the file has no default export expression.");
  }
  const bindings = collectConstBindings(statements);
  const resolvedExport = resolveExpression(defaultExport.value, bindings);
  if (resolvedExport.type !== "CallExpression") {
    return refuseConfig("the default export is not a Stack(...) call.");
  }
  if (!callsAlchemyStack(resolvedExport, collectAlchemyImports(statements))) {
    return refuseConfig("the default export does not call Stack from alchemy.");
  }
  const firstArgument = resolvedExport.arguments[0];
  if (firstArgument === undefined || firstArgument.type === "SpreadElement") {
    return refuseConfig("the Stack(...) call has no literal stack name as its first argument.");
  }
  if (optionsCanOverrideName(resolvedExport.arguments[1])) {
    return refuseConfig("the Stack(...) options may override the stack name.");
  }
  const name = stringLiteralOf(resolveExpression(firstArgument, bindings));
  return Option.isSome(name) && isValidStackName(name.value)
    ? Effect.succeed(name.value)
    : refuseConfig("the stack name is not a valid literal string.");
};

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
  return statement?.type === "ExpressionStatement"
    ? stringLiteralOf(statement.expression)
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
    // A diagnostic of the parser quotes text from the module, and the config can set the
    // module names (`build.output.chunkFileNames`), so the refusal holds neither.
    return refuse("cannot parse a module of the bundle.");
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
        "The start of the API Worker loads the init chunk with a static import. Load apps/api/src/ApiRuntime.ts only with import().",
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
