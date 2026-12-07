/**
 * The configuration contract between the code and `.env.schema`.
 *
 * - `declaredItems` reads the items of a Varlock schema file and their tags.
 * - `readNames` finds the configuration names that a source file reads:
 *   the argument of a `Config` constructor, a property of `process.env` or of
 *   a Worker `env`, a property of a `NodeJS.ProcessEnv` parameter named
 *   `variables`, and each
 *   upper-case string literal with an underscore in a file that reads
 *   configuration (a name in a constant, such as `MONITORING_SECRET_NAMES`).
 *   This package reads no configuration, so the contract skips it.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Str from "effect/String";

interface SchemaItem {
  readonly name: string;
  /**
   * `@tag(elixir)` for the section that phase 12 deletes, `@internal` for a
   * Varlock-only item, `@tag(external)` for a value that a tool outside the
   * code reads (`cf`).
   */
  readonly exempt: boolean;
  /**
   * `@internal`: `varlock run` removes the item from the environment of the command, so no code
   * can read it.
   */
  readonly internal: boolean;
}

const ITEM = /^([A-Z][A-Z0-9_]*)=/u;

/** The items of a schema file. The comment lines above an item hold its decorators. */
export const declaredItems = (schema: string): ReadonlyArray<SchemaItem> => {
  const items: Array<SchemaItem> = [];
  let comments: Array<string> = [];
  for (const line of Str.split("\n")(schema)) {
    const item = ITEM.exec(line);
    if (item !== null) {
      const decorators = Arr.join(comments, " ");
      items.push({
        name: item[1] ?? "",
        exempt: Arr.some(["@tag(elixir)", "@tag(external)", "@internal"], (tag) =>
          Str.includes(tag)(decorators),
        ),
        internal: Str.includes("@internal")(decorators),
      });
      comments = [];
    } else if (Str.startsWith("#")(line)) {
      comments.push(line);
    } else {
      comments = [];
    }
  }
  return items;
};

/** The names of the item lines of an env file that only sets values (`.env.preview`). */
const assignedNames = (envFile: string): ReadonlyArray<string> =>
  Arr.flatMap(Str.split("\n")(envFile), (line) => {
    const name = ITEM.exec(line)?.[1];
    return name === undefined ? [] : [name];
  });

const READS_CONFIG = /effect\/Config|process\.env|NodeJS\.ProcessEnv|\benv\.[A-Z]/u;

const PATTERNS: ReadonlyArray<RegExp> = [
  /Config\.[A-Za-z]+\(\s*"([A-Z][A-Z0-9_]*)"/gu,
  /process\.env\.([A-Z][A-Z0-9_]*)/gu,
  // A Worker env name without an underscore is a binding (`env.API`), and
  // `import.meta.env` is Vite, so both stay out.
  /(?<!meta\.)\benv\.([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)/gu,
  /(?<!meta\.)\benv\[\s*"([A-Z][A-Z0-9_]*)"\s*\]/gu,
  /variables\.([A-Z][A-Z0-9_]*)/gu,
  /"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)"/gu,
];

/** The configuration names that one source file reads. */
export const readNames = (source: string): ReadonlyArray<string> =>
  READS_CONFIG.test(source)
    ? Arr.dedupe(
        Arr.flatMap(PATTERNS, (pattern) =>
          Arr.flatMap(Arr.fromIterable(Str.matchAll(pattern)(source)), (match) =>
            match[1] === undefined ? [] : [match[1]],
          ),
        ),
      )
    : [];

/** The source files of the contract: product code and tools, without tests and copies. */
const isContractSource = (file: string): boolean =>
  /\.(ts|tsx|mjs)$/u.test(file) &&
  (file === "alchemy.run.ts" ||
    /^(apps\/[^/]+\/(src|contract)|packages\/[^/]+\/src|lib\/[^/]+\/src|tools\/[^/]+\/src|tooling)\//u.test(
      file,
    ) ||
    // The parity lane of the outbound transport reads its recordings in a test file.
    /^lib\/[^/]+\/parity\//u.test(file)) &&
  (/^lib\/[^/]+\/parity\//u.test(file) ||
    !/(\.test\.tsx?$|\/test\/|\/fixtures\/|\/public\/|^tools\/env\/)/u.test(file));

interface ContractReport {
  /** Read by the code, not declared in the schema. */
  readonly undeclared: ReadonlyArray<string>;
  /** Declared in the schema, read by no code, and not exempt. */
  readonly unread: ReadonlyArray<string>;
  /** Set in a stage file, not declared in the schema. */
  readonly unknownInStageFiles: ReadonlyArray<string>;
  /** Read by the code and marked `@internal`, so `varlock run` hides the value from the code. */
  readonly hidden: ReadonlyArray<string>;
}

export const compareContract = (input: {
  readonly schema: ReadonlyArray<SchemaItem>;
  readonly read: ReadonlyArray<string>;
  readonly stageFiles: ReadonlyArray<string>;
}): ContractReport => {
  const declared = Arr.map(input.schema, (item) => item.name);
  return {
    undeclared: Arr.sort(
      Arr.filter(Arr.dedupe(input.read), (name) => !Arr.contains(declared, name)),
      Str.Order,
    ),
    unread: Arr.sort(
      Arr.flatMap(input.schema, (item) =>
        item.exempt || Arr.contains(input.read, item.name) ? [] : [item.name],
      ),
      Str.Order,
    ),
    unknownInStageFiles: Arr.sort(
      Arr.filter(Arr.dedupe(input.stageFiles), (name) => !Arr.contains(declared, name)),
      Str.Order,
    ),
    hidden: Arr.sort(
      Arr.flatMap(input.schema, (item) =>
        item.internal && Arr.contains(input.read, item.name) ? [item.name] : [],
      ),
      Str.Order,
    ),
  };
};

/** The folders of each workspace package that the contract reads. */
const PACKAGE_FOLDERS = ["src", "contract", "parity"];

/**
 * Reads the contract sources, `.env.schema` and the stage files from the
 * repository root. It reads only the source folders of each package, so
 * no `node_modules` folder is read.
 */
export const readContract = (
  root: string,
): Effect.Effect<ContractReport, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const read = (file: string): Effect.Effect<string, PlatformError.PlatformError> =>
      fs.readFileString(path.join(root, file));
    const filesIn = (
      dir: string,
    ): Effect.Effect<ReadonlyArray<string>, PlatformError.PlatformError> =>
      // A missing folder, or a file such as `lib/isagentready.ex`, holds no source.
      Effect.flatMap(
        Effect.option(fs.stat(path.join(root, dir))),
        (info): Effect.Effect<ReadonlyArray<string>, PlatformError.PlatformError> =>
          info._tag === "Some" && info.value.type === "Directory"
            ? Effect.map(fs.readDirectory(path.join(root, dir), { recursive: true }), (files) =>
                Arr.map(files, (file) => `${dir}/${file}`),
              )
            : Effect.succeed([]),
      );
    const packageDirs = yield* Effect.forEach(["apps", "packages", "lib", "tools"], (top) =>
      Effect.map(fs.readDirectory(path.join(root, top)), (names) =>
        Arr.flatMap(names, (name) =>
          Arr.map(PACKAGE_FOLDERS, (folder) => `${top}/${name}/${folder}`),
        ),
      ),
    );
    const files = Arr.filter(
      [
        "alchemy.run.ts",
        ...(yield* filesIn("tooling")),
        ...Arr.flatten(yield* Effect.forEach(Arr.flatten(packageDirs), filesIn)),
      ],
      isContractSource,
    );
    const names = Arr.flatten(
      yield* Effect.forEach(files, (file) => Effect.map(read(file), readNames)),
    );
    const isPublicExport = yield* fs.exists(path.join(root, ".public-export"));
    const stageFiles = isPublicExport
      ? []
      : [
          ...assignedNames(yield* read(".env.preview")),
          ...assignedNames(yield* read(".env.production")),
        ];
    return compareContract({
      schema: declaredItems(yield* read(".env.schema")),
      read: names,
      stageFiles,
    });
  });
