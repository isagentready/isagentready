/**
 * Port of `Isagentready.Scanning.CheckpointCatalog.Loader`: reads and
 * validates the methodology data files of `priv/methodology`.
 *
 * Elixir validates the files at compile time and stops the build on an
 * error. The port validates the imported files when the catalog module loads
 * (`data.ts`), and a unit test loads the shipped files. Each error names the
 * file and the rule, with the messages of the Elixir loader.
 *
 * The port also checks the type of each text and list field. The Elixir
 * loader accepts any JSON value there and fails later, at the first use.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { elixirMapEntries } from "../elixir.ts";
import { emptyRecord, setOwn } from "../record.ts";
import { asciiSpace } from "../regex.ts";

/** A data file: its path below `priv/methodology` and its decoded JSON. */
export interface DataFile {
  readonly path: string;
  readonly data: unknown;
}

/** The `ArgumentError` of the loader: `"<path>: <message>"`. */
export class CatalogFileInvalid extends Schema.TaggedError<CatalogFileInvalid>()(
  "@isagentready/scanner/CatalogFileInvalid",
  { path: Schema.String, message: Schema.String },
) {}

export const stages: ReadonlyArray<string> = ["find", "read", "act"];
export const evidenceTypes: ReadonlyArray<string> = [
  "measured_study",
  "scanner_data",
  "recommendation",
];
const strengths: ReadonlyArray<string> = ["MUST", "SHOULD", "MAY"];
const arMappings: ReadonlyArray<string> = ["full", "partial", "none"];
const arEvidence: ReadonlyArray<string> = ["study", "scanner", "rec"];
const referenceKinds: ReadonlyArray<string> = ["spec", "study", "guide"];
const languages: ReadonlyArray<string> = [
  "json",
  "html",
  "nginx",
  "text",
  "markdown",
  "xml",
  "javascript",
];
const catalogCategories: ReadonlyArray<string> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
  "training_exposure",
];
const placeholders: ReadonlyArray<string> = ["domain", "origin"];
const longBodyOptions: ReadonlyArray<string> = ["data", "form", "upload-file", "json"];

// `\A ... \z`. Each pattern runs on a short field of a data file.
const stableIdPattern = /^ia\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const placeholderPattern = /(?<!%)\{([a-z_]+)\}/g;
const whitespaceRun = new RegExp(`${asciiSpace}+`);
const shortBodyOption = /^-[A-Za-z]*[dFT]/;
const writeMethod = new RegExp(
  `(?:^|${asciiSpace})(?:-[A-Za-z]*X${asciiSpace}*|--request[\\t\\n\\v\\f\\r =]+)['"]?(?:[Pp][Oo][Ss][Tt]|[Pp][Uu][Tt]|[Pp][Aa][Tt][Cc][Hh]|[Dd][Ee][Ll][Ee][Tt][Ee])`,
);

export type Stage = "find" | "read" | "act";
export type Strength = "MUST" | "SHOULD" | "MAY";

export interface Reference {
  readonly title: string;
  readonly url: string;
  readonly kind: string;
}

export interface FixStep {
  readonly order: number;
  readonly action: string;
  readonly code_example: string | null;
  readonly language: string | null;
}

export interface Fix {
  readonly summary: string;
  readonly steps: ReadonlyArray<FixStep>;
  readonly skill: { readonly name: string; readonly anchor: string };
}

export interface Verify {
  readonly command: string | null;
  readonly expect: string | null;
}

export interface Lifecycle {
  readonly introduced: string;
  readonly revised: ReadonlyArray<string>;
  readonly retired: string | null;
  readonly replaced_by: string | null;
}

export interface DefinitionTextsNl {
  readonly name: string;
  readonly why: string;
  readonly fix_summary: string;
  readonly steps: ReadonlyArray<string>;
  readonly verify_expect: string | null;
}

/** One checkpoint file after validation (the raw definition). */
export interface RawDefinition {
  readonly id: string;
  readonly legacy_id: string;
  readonly ar_practice_ids: ReadonlyArray<string>;
  readonly ar_mapping: string;
  readonly name: string;
  readonly category: string;
  readonly stage: string;
  readonly strength: Strength | null;
  readonly evidence_type: string;
  readonly evidence_source: { readonly title: string; readonly url: string } | null;
  readonly why: string;
  readonly references: ReadonlyArray<Reference>;
  readonly fix: Fix;
  readonly verify: Verify;
  readonly lifecycle: Lifecycle;
  readonly i18n: { readonly nl: DefinitionTextsNl };
  readonly expected?: string | null;
}

export interface ArPractice {
  readonly id: string;
  readonly name: string;
  readonly stage: string;
  readonly strength: Strength;
  readonly evidence: string;
  readonly stat: unknown;
  readonly url: unknown;
  readonly checkpoint_ids: ReadonlyArray<string>;
  readonly verification: {
    readonly coverage: string;
    readonly scope: string;
    readonly limitations: string;
  };
  readonly i18n: {
    readonly nl: { readonly name: string; readonly scope: string; readonly limitations: string };
  };
}

export interface VersionNote {
  readonly version: string;
  readonly date: string;
  readonly summary: string;
  readonly introduced: ReadonlyArray<string>;
  readonly revised: ReadonlyArray<string>;
  readonly retired: ReadonlyArray<string>;
  readonly scoring: { readonly max_scores: Readonly<Record<string, number>> };
  readonly i18n: { readonly nl: { readonly summary: string } };
}

type Fields = Readonly<Record<string, unknown>>;

/** A validation step: the value, or the first error of the file. */
type Check<A> = Result.Result<A, CatalogFileInvalid>;

const fail = (path: string, message: string): Check<never> =>
  Result.fail(new CatalogFileInvalid({ path, message }));

const check = (condition: boolean, path: string, message: string): Check<void> =>
  condition ? Result.void : fail(path, message);

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

const get = (fields: Fields, key: string): unknown =>
  Object.getOwnPropertyDescriptor(fields, key)?.value;

/** `inspect/1` of a key without quotes or backslashes, as the data files use. */
const inspectKey = (key: string): string => `"${key}"`;

/**
 * `atomize!/4`: every key is known and every required key is present. Elixir
 * checks the keys of a small map in byte order, so the first error is the
 * same.
 */
const keysOf = (
  value: unknown,
  required: ReadonlyArray<string>,
  optional: ReadonlyArray<string>,
  path: string,
): Check<Fields> => {
  if (!isFields(value)) {
    return fail(path, "expected a JSON object");
  }
  const allowed = [...required, ...optional];
  for (const [key] of elixirMapEntries(Rec.toEntries(value))) {
    if (!Arr.contains(allowed, key)) {
      return fail(path, `unknown key ${inspectKey(key)}`);
    }
  }
  for (const key of required) {
    if (!Rec.has(value, key)) {
      return fail(path, `missing key ${key}`);
    }
  }
  return Result.succeed(value);
};

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

const stringField = (fields: Fields, key: string, path: string): Check<string> => {
  const value = get(fields, key);
  return typeof value === "string" ? Result.succeed(value) : fail(path, `${key} must be a string`);
};

const nullableString = (fields: Fields, key: string, path: string): Check<string | null> => {
  const value = get(fields, key);
  return value === null || value === undefined
    ? Result.succeed(null)
    : typeof value === "string"
      ? Result.succeed(value)
      : fail(path, `${key} must be a string or null`);
};

const stringList = (value: unknown, path: string, message: string): Check<ReadonlyArray<string>> =>
  Arr.isArray(value) && Arr.every(value, (item) => typeof item === "string")
    ? Result.succeed(Arr.filter(value, (item): item is string => typeof item === "string"))
    : fail(path, message);

const basename = (path: string): string => {
  const slash = Option.getOrElse(Str.lastIndexOf("/")(path), () => -1);
  const name = Str.slice(path, slash + 1);
  return Str.endsWith(name, ".json") ? Str.slice(name, 0, name.length - 5) : name;
};

const strengthRank = (strength: string): number =>
  strength === "MUST" ? 3 : strength === "SHOULD" ? 2 : strength === "MAY" ? 1 : 0;

const isStrength = (value: unknown): value is Strength =>
  typeof value === "string" && Arr.contains(strengths, value);

/**
 * `write_command?/1`: the shell command can send a request body or a write
 * method. It finds the curl body options (also in a group of short options
 * such as `-sd`) and `-X` or `--request` with a write method.
 */
export const isWriteCommand = (command: string): boolean => {
  const tokens = Arr.filter(Str.split(command, whitespaceRun), (token) => token !== "");
  const bodyOption = (token: string): boolean =>
    Str.startsWith(token, "--")
      ? Arr.some(longBodyOptions, (option) => Str.startsWith(Str.slice(token, 2), option))
      : shortBodyOption.test(token);
  return Arr.some(tokens, bodyOption) || writeMethod.test(command);
};

const parseTextsNl = (i18n: unknown, keys: ReadonlyArray<string>, path: string): Check<Fields> =>
  Result.flatMap(keysOf(i18n, ["nl"], [], path), (outer) =>
    Result.flatMap(keysOf(get(outer, "nl"), keys, [], path), (nl) => {
      for (const key of keys) {
        if (!isText(get(nl, key))) {
          return fail(path, `i18n.nl.${key} needs a text`);
        }
      }
      return Result.succeed(nl);
    }),
  );

const parseVerification = (raw: unknown, path: string): Check<ArPractice["verification"]> =>
  Result.flatMap(keysOf(raw, ["coverage", "scope", "limitations"], [], path), (verification) => {
    const coverage = get(verification, "coverage");
    const scope = get(verification, "scope");
    const limitations = get(verification, "limitations");
    if (coverage !== "partial") {
      return fail(path, "AR verification must remain partial");
    }
    if (!isText(scope)) {
      return fail(path, "verification.scope needs a text");
    }
    if (!isText(limitations)) {
      return fail(path, "verification.limitations needs a text");
    }
    return Result.succeed({ coverage, scope, limitations });
  });

const practiceKeys = [
  "id",
  "name",
  "stage",
  "strength",
  "evidence",
  "stat",
  "url",
  "checkpoint_ids",
  "verification",
  "i18n",
];

const parsePractice = (raw: unknown, path: string): Check<ArPractice> =>
  Result.gen(function* () {
    const practice = yield* keysOf(raw, practiceKeys, [], path);
    const verification = yield* parseVerification(get(practice, "verification"), path);
    const nl = yield* parseTextsNl(get(practice, "i18n"), ["name", "scope", "limitations"], path);
    const id = yield* stringField(practice, "id", path);
    const name = yield* stringField(practice, "name", path);
    const stage = get(practice, "stage");
    const strength = get(practice, "strength");
    const evidence = get(practice, "evidence");
    yield* check(
      typeof stage === "string" && Arr.contains(stages, stage),
      path,
      `invalid stage for ${id}`,
    );
    if (!isStrength(strength)) {
      return yield* fail(path, `invalid strength ${id}`);
    }
    yield* check(
      typeof evidence === "string" && Arr.contains(arEvidence, evidence),
      path,
      `invalid evidence for ${id}`,
    );
    const checkpointIds = yield* stringList(
      get(practice, "checkpoint_ids"),
      path,
      "checkpoint_ids must be a list",
    );
    return {
      id,
      name,
      stage: typeof stage === "string" ? stage : "",
      strength,
      evidence: typeof evidence === "string" ? evidence : "",
      stat: get(practice, "stat"),
      url: get(practice, "url"),
      checkpoint_ids: checkpointIds,
      verification,
      i18n: {
        nl: {
          name: String(get(nl, "name")),
          scope: String(get(nl, "scope")),
          limitations: String(get(nl, "limitations")),
        },
      },
    };
  });

const unique = (values: ReadonlyArray<string>, path: string, label: string): Check<void> => {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  const duplicates = Arr.filter([...counts.entries()], ([, count]) => count > 1);
  return check(
    duplicates.length === 0,
    path,
    `duplicate ${label}: [${Arr.join(
      Arr.map(duplicates, ([value]) => `"${value}"`),
      ", ",
    )}]`,
  );
};

/** `load_ar_practices!/1`: the practice list of `ar_practices.json`. */
export const loadArPractices = (
  file: DataFile,
): Check<{ readonly spec_version: string; readonly practices: ReadonlyArray<ArPractice> }> =>
  Result.gen(function* () {
    if (!isFields(file.data)) {
      return yield* fail(file.path, "expected a JSON object");
    }
    const practices = get(file.data, "practices");
    if (!Arr.isArray(practices)) {
      return yield* fail(file.path, "practices must be a list");
    }
    const parsed = yield* Result.all(
      Arr.map(practices, (practice) => parsePractice(practice, file.path)),
    );
    yield* unique(
      Arr.map(parsed, (practice) => practice.id),
      file.path,
      "practice id",
    );
    const specVersion = yield* stringField(file.data, "spec_version", file.path);
    return { spec_version: specVersion, practices: parsed };
  });

const definitionKeys = [
  "id",
  "legacy_id",
  "ar_practice_ids",
  "ar_mapping",
  "name",
  "category",
  "stage",
  "strength",
  "evidence_type",
  "evidence_source",
  "why",
  "references",
  "fix",
  "verify",
  "lifecycle",
  "i18n",
];

const parseEvidenceSource = (
  value: unknown,
  path: string,
): Check<RawDefinition["evidence_source"]> =>
  value === null || value === undefined
    ? Result.succeed(null)
    : Result.flatMap(keysOf(value, ["title", "url"], [], path), (source) =>
        Result.flatMap(stringField(source, "title", path), (title) =>
          Result.map(stringField(source, "url", path), (url) => ({ title, url })),
        ),
      );

const parseReference = (value: unknown, path: string): Check<Reference> =>
  Result.gen(function* () {
    const reference = yield* keysOf(value, ["title", "url", "kind"], [], path);
    return {
      title: yield* stringField(reference, "title", path),
      url: yield* stringField(reference, "url", path),
      kind: yield* stringField(reference, "kind", path),
    };
  });

const parseStep = (value: unknown, path: string): Check<FixStep> =>
  Result.gen(function* () {
    const step = yield* keysOf(value, ["order", "action", "code_example", "language"], [], path);
    const order = get(step, "order");
    return {
      order: typeof order === "number" ? order : Number.NaN,
      action: yield* stringField(step, "action", path),
      code_example: yield* nullableString(step, "code_example", path),
      language: yield* nullableString(step, "language", path),
    };
  });

const parseFix = (value: unknown, path: string): Check<Fix> =>
  Result.gen(function* () {
    const fix = yield* keysOf(value, ["summary", "steps", "skill"], [], path);
    const steps = get(fix, "steps");
    if (!Arr.isArray(steps)) {
      return yield* fail(path, "fix.steps must be a list");
    }
    const parsedSteps = yield* Result.all(Arr.map(steps, (step) => parseStep(step, path)));
    const skill = yield* keysOf(get(fix, "skill"), ["name", "anchor"], [], path);
    return {
      summary: yield* stringField(fix, "summary", path),
      steps: parsedSteps,
      skill: {
        name: yield* stringField(skill, "name", path),
        anchor: yield* stringField(skill, "anchor", path),
      },
    };
  });

const parseVerify = (value: unknown, path: string): Check<Verify> =>
  Result.gen(function* () {
    const verify = yield* keysOf(value, ["command", "expect"], [], path);
    return {
      command: yield* nullableString(verify, "command", path),
      expect: yield* nullableString(verify, "expect", path),
    };
  });

const parseLifecycle = (value: unknown, path: string): Check<Lifecycle> =>
  Result.gen(function* () {
    const lifecycle = yield* keysOf(
      value,
      ["introduced", "revised", "retired", "replaced_by"],
      [],
      path,
    );
    const introduced = get(lifecycle, "introduced");
    yield* check(
      typeof introduced === "string" && datePattern.test(introduced),
      path,
      "lifecycle.introduced must be a date",
    );
    const revised = yield* stringList(
      get(lifecycle, "revised"),
      path,
      "lifecycle.revised must be a list",
    );
    const retired = get(lifecycle, "retired");
    yield* check(
      retired === null || (typeof retired === "string" && datePattern.test(retired)),
      path,
      "invalid retired",
    );
    return {
      introduced: typeof introduced === "string" ? introduced : "",
      revised,
      retired: typeof retired === "string" ? retired : null,
      replaced_by: yield* nullableString(lifecycle, "replaced_by", path),
    };
  });

const parseDefinitionNl = (value: unknown, path: string): Check<DefinitionTextsNl> =>
  Result.gen(function* () {
    const outer = yield* keysOf(value, ["nl"], [], path);
    const nl = yield* keysOf(
      get(outer, "nl"),
      ["name", "why", "fix_summary", "steps"],
      ["verify_expect"],
      path,
    );
    const steps = get(nl, "steps");
    if (!Arr.isArray(steps)) {
      return yield* fail(path, "i18n.nl.steps must match fix.steps");
    }
    const stepTexts = Arr.filter(steps, isText);
    const texts = Arr.filter([get(nl, "name"), get(nl, "why"), get(nl, "fix_summary")], isText);
    const [name, why, fixSummary] = texts;
    if (
      name === undefined ||
      why === undefined ||
      fixSummary === undefined ||
      stepTexts.length !== steps.length
    ) {
      return yield* fail(path, "i18n.nl needs all texts");
    }
    const verifyExpect = yield* nullableString(nl, "verify_expect", path);
    return { name, why, fix_summary: fixSummary, steps: stepTexts, verify_expect: verifyExpect };
  });

/** `Enum.max_by(&strength_rank/1)` over the AR levels of the practice ids. The first wins a tie. */
const strongestOf = (
  ids: ReadonlyArray<string>,
  practiceStrengths: ReadonlyMap<string, Strength>,
): Strength | undefined =>
  Arr.reduce(ids, undefined, (strongest: Strength | undefined, id) => {
    const strength = practiceStrengths.get(id);
    return strength !== undefined &&
      (strongest === undefined || strengthRank(strength) > strengthRank(strongest))
      ? strength
      : strongest;
  });

const validateAr = (
  definition: RawDefinition,
  path: string,
  practiceStrengths: ReadonlyMap<string, Strength>,
): Check<void> =>
  Result.gen(function* () {
    const mapping = definition.ar_mapping;
    const ids = definition.ar_practice_ids;
    yield* check(
      mapping !== "none" || ids.length === 0,
      path,
      "ar_mapping none needs empty ar_practice_ids",
    );
    yield* check(
      mapping === "none" || ids.length > 0,
      path,
      `ar_mapping ${mapping} needs ar_practice_ids`,
    );
    for (const id of ids) {
      yield* check(practiceStrengths.has(id), path, `unknown AR practice ${id}`);
    }
    if (mapping === "full") {
      const strongest = strongestOf(ids, practiceStrengths);
      yield* check(
        definition.strength === strongest,
        path,
        `full AR mapping needs strength ${strongest ?? ""}`,
      );
    }
  });

const validateFix = (definition: RawDefinition, path: string): Check<void> =>
  Result.gen(function* () {
    const fix = definition.fix;
    yield* check(fix.summary !== "", path, "fix.summary is required");
    yield* check(fix.steps.length > 0, path, "fix.steps needs at least one step");
    for (const [index, step] of fix.steps.entries()) {
      yield* check(
        step.order === index + 1,
        path,
        "fix.steps order must start at 1 and increase by 1",
      );
      yield* check(
        step.language === null || Arr.contains(languages, step.language),
        path,
        "invalid step language",
      );
      yield* check(
        step.code_example === null || step.language !== null,
        path,
        "code needs language",
      );
    }
    const nl = definition.i18n.nl;
    yield* check(nl.steps.length === fix.steps.length, path, "i18n.nl.steps must match fix.steps");
  });

const validateVerify = (verify: Verify, path: string): Check<void> =>
  Result.gen(function* () {
    const command = verify.command;
    if (command === null) {
      return;
    }
    yield* check(Str.startsWith(command, "curl "), path, "verify.command must start with curl");
    yield* check(!isWriteCommand(command), path, "verify.command must be read-only");
    // `%{http_code}` is a curl write-out variable, not a placeholder.
    for (const match of Str.matchAll(command, placeholderPattern)) {
      const name = match[1] ?? "";
      yield* check(Arr.contains(placeholders, name), path, `unknown placeholder {${name}}`);
    }
  });

const validateDefinition = (
  definition: RawDefinition,
  path: string,
  practiceStrengths: ReadonlyMap<string, Strength>,
): Check<void> =>
  Result.gen(function* () {
    yield* check(stableIdPattern.test(definition.id), path, "id must match ia.<kebab-slug>");
    yield* check(basename(path) === definition.id, path, "file name must match id");
    yield* check(Arr.contains(catalogCategories, definition.category), path, "invalid category");
    yield* check(Arr.contains(stages, definition.stage), path, "invalid stage");
    yield* check(
      Arr.contains(evidenceTypes, definition.evidence_type),
      path,
      "invalid evidence_type",
    );
    yield* check(Arr.contains(arMappings, definition.ar_mapping), path, "invalid ar_mapping");
    yield* validateAr(definition, path, practiceStrengths);
    for (const reference of definition.references) {
      yield* check(Arr.contains(referenceKinds, reference.kind), path, "invalid reference kind");
      yield* check(Str.startsWith(reference.url, "https://"), path, "reference url needs https");
    }
    yield* validateFix(definition, path);
    yield* validateVerify(definition.verify, path);
    if (definition.verify.expect === null) {
      yield* check(
        definition.i18n.nl.verify_expect === null,
        path,
        "i18n.nl.verify_expect needs verify.expect",
      );
    } else {
      yield* check(
        isText(definition.i18n.nl.verify_expect),
        path,
        "i18n.nl.verify_expect needs a text",
      );
    }
  });

/** An enum field: its text, or "" so that the membership check fails as in Elixir. */
const textOrEmpty = (fields: Fields, key: string): string => {
  const value = get(fields, key);
  return typeof value === "string" ? value : "";
};

const loadCheckpoint = (
  file: DataFile,
  practiceStrengths: ReadonlyMap<string, Strength>,
): Check<RawDefinition> =>
  Result.gen(function* () {
    const path = file.path;
    const fields = yield* keysOf(file.data, definitionKeys, ["expected"], path);
    const evidenceSource = yield* parseEvidenceSource(get(fields, "evidence_source"), path);
    const referencesValue = get(fields, "references");
    if (!Arr.isArray(referencesValue)) {
      return yield* fail(path, "references must be a list");
    }
    const references = yield* Result.all(
      Arr.map(referencesValue, (reference) => parseReference(reference, path)),
    );
    const fix = yield* parseFix(get(fields, "fix"), path);
    const verify = yield* parseVerify(get(fields, "verify"), path);
    const lifecycle = yield* parseLifecycle(get(fields, "lifecycle"), path);
    const nl = yield* parseDefinitionNl(get(fields, "i18n"), path);
    const id = get(fields, "id");
    yield* check(typeof id === "string", path, "id must match ia.<kebab-slug>");
    const legacyId = get(fields, "legacy_id");
    yield* check(typeof legacyId === "string", path, "legacy_id must be a string");
    const strength = get(fields, "strength");
    yield* check(strength === null || isStrength(strength), path, "invalid strength");
    const arPracticeIds = yield* stringList(
      get(fields, "ar_practice_ids"),
      path,
      "ar_practice_ids must be a list",
    );
    const expected = get(fields, "expected");
    const definition: RawDefinition = {
      id: typeof id === "string" ? id : "",
      legacy_id: typeof legacyId === "string" ? legacyId : "",
      ar_practice_ids: arPracticeIds,
      ar_mapping: textOrEmpty(fields, "ar_mapping"),
      name: yield* stringField(fields, "name", path),
      category: textOrEmpty(fields, "category"),
      stage: textOrEmpty(fields, "stage"),
      strength: isStrength(strength) ? strength : null,
      evidence_type: textOrEmpty(fields, "evidence_type"),
      evidence_source: evidenceSource,
      why: yield* stringField(fields, "why", path),
      references,
      fix,
      verify,
      lifecycle,
      i18n: { nl },
      ...(Rec.has(fields, "expected")
        ? { expected: typeof expected === "string" ? expected : null }
        : {}),
    };
    yield* validateDefinition(definition, path, practiceStrengths);
    return definition;
  });

/** `load_checkpoints!/2`: every checkpoint file, validated against the AR practice ids. */
export const loadCheckpoints = (
  files: ReadonlyArray<DataFile>,
  practices: ReadonlyArray<Pick<ArPractice, "id" | "strength">>,
): Check<ReadonlyArray<RawDefinition>> =>
  Result.gen(function* () {
    const practiceStrengths = new Map(
      Arr.map(practices, (practice) => [practice.id, practice.strength] as const),
    );
    const definitions = yield* Result.all(
      Arr.map(files, (file) => loadCheckpoint(file, practiceStrengths)),
    );
    yield* unique(
      Arr.map(definitions, (definition) => definition.id),
      "checkpoints",
      "id",
    );
    yield* unique(
      Arr.map(definitions, (definition) => definition.legacy_id),
      "checkpoints",
      "legacy_id",
    );
    return definitions;
  });

const versionKeys = [
  "version",
  "date",
  "summary",
  "introduced",
  "revised",
  "retired",
  "scoring",
  "i18n",
];

const loadVersion = (file: DataFile, known: ReadonlySet<string>): Check<VersionNote> =>
  Result.gen(function* () {
    const path = file.path;
    const note = yield* keysOf(file.data, versionKeys, [], path);
    const nl = yield* parseTextsNl(get(note, "i18n"), ["summary"], path);
    const version = yield* stringField(note, "version", path);
    yield* check(basename(path) === version, path, "file name must match version");
    const date = get(note, "date");
    yield* check(
      typeof date === "string" && datePattern.test(date),
      path,
      "date must be YYYY-MM-DD",
    );
    const scoring = get(note, "scoring");
    const maxScoresValue = isFields(scoring) ? get(scoring, "max_scores") : undefined;
    const maxScores = emptyRecord<number>();
    if (isFields(maxScoresValue)) {
      for (const [id, points] of Rec.toEntries(maxScoresValue)) {
        if (typeof points !== "number") {
          return yield* fail(path, `max_scores.${id} must be a number`);
        }
        setOwn(maxScores, id, points);
      }
    }
    const introduced = yield* stringList(
      get(note, "introduced"),
      path,
      "introduced must be a list",
    );
    const revised = yield* stringList(get(note, "revised"), path, "revised must be a list");
    const retired = yield* stringList(get(note, "retired"), path, "retired must be a list");
    for (const id of [...introduced, ...revised, ...retired, ...Rec.keys(maxScores)]) {
      yield* check(known.has(id), path, `unknown checkpoint ${id}`);
    }
    return {
      version,
      date: typeof date === "string" ? date : "",
      summary: yield* stringField(note, "summary", path),
      introduced,
      revised,
      retired,
      scoring: { max_scores: maxScores },
      i18n: { nl: { summary: String(get(nl, "summary")) } },
    };
  });

/** `load_versions!/2`: every version note, newest first. */
export const loadVersions = (
  files: ReadonlyArray<DataFile>,
  legacyIds: ReadonlyArray<string>,
): Check<ReadonlyArray<VersionNote>> => {
  const known = new Set(legacyIds);
  return Result.map(Result.all(Arr.map(files, (file) => loadVersion(file, known))), (notes) =>
    [...notes].sort((left, right) =>
      left.version < right.version ? 1 : left.version > right.version ? -1 : 0,
    ),
  );
};
