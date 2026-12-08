/**
 * An ignore pattern that names one file must give the full path of that file. A pattern such as
 * `**\/routeTree.gen.ts` matches a file with that name in each folder. Fallow and oxlint then skip a
 * new file with that name, and the zone rules and the lint rules do not see it (issue #271).
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import config from "../../../vite.config.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

const FallowConfig = Schema.fromJsonString(
  Schema.Struct({ ignorePatterns: Schema.Array(Schema.String) }),
);

/** The glob characters that let one segment match more than one name. */
const GLOB_CHARACTERS = ["*", "?", "[", "{"];

const hasGlob = (segment: string): boolean =>
  Arr.some(GLOB_CHARACTERS, (character) => Str.includes(character)(segment));

/** A negated pattern (`!name`) includes files again, so it cannot hide a file. */
const isNegation = (pattern: string): boolean => Str.startsWith("!")(pattern);

/** True when the last segment names a file and an earlier segment has a glob. */
const isUnanchoredFilePattern = (pattern: string): boolean => {
  const segments = Str.split(pattern, "/");
  const last = Arr.lastNonEmpty(segments);
  return (
    !isNegation(pattern) &&
    !hasGlob(last) &&
    Str.includes(".")(last) &&
    Arr.some(Arr.dropRight(segments, 1), hasGlob)
  );
};

/**
 * oxfmt and oxlint read an ignore pattern as a `.gitignore` line. A pattern without a slash then
 * matches a file with that name in each folder. A leading slash anchors it to the root.
 */
const isBareFileName = (pattern: string): boolean =>
  !isNegation(pattern) &&
  !Str.includes("/")(pattern) &&
  !hasGlob(pattern) &&
  Str.includes(".")(pattern);

const unanchored = (patterns: ReadonlyArray<string>): ReadonlyArray<string> =>
  Arr.filter(patterns, isUnanchoredFilePattern);

const unanchoredGitignore = (patterns: ReadonlyArray<string>): ReadonlyArray<string> =>
  Arr.filter(patterns, (pattern) => isUnanchoredFilePattern(pattern) || isBareFileName(pattern));

describe("the ignore patterns of the root configuration", () => {
  it("detects a file pattern without a folder", () => {
    expect(isUnanchoredFilePattern("**/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("apps/**/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("test/*/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("apps/web-*/src/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("test/{replay,selfscan}/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("test/repla?/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("test/[rs]*/routeTree.gen.ts")).toBe(true);
    expect(isUnanchoredFilePattern("!**/routeTree.gen.ts")).toBe(false);
    expect(isUnanchoredFilePattern("apps/web/src/routeTree.gen.ts")).toBe(false);
    expect(isUnanchoredFilePattern("**/.alchemy/**")).toBe(false);
    expect(isUnanchoredFilePattern("packages/*/test/fixtures/**/*.json")).toBe(false);
  });

  it("detects a bare file name in a .gitignore pattern", () => {
    expect(isBareFileName("routeTree.gen.ts")).toBe(true);
    expect(isBareFileName("fly.toml")).toBe(true);
    expect(isBareFileName("/fly.toml")).toBe(false);
    expect(isBareFileName("!fly.toml")).toBe(false);
    expect(isBareFileName("apps/web/src/routeTree.gen.ts")).toBe(false);
  });

  it.effect("give the full path of each single file in .fallowrc.json", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const text = yield* fs.readFileString(`${root}.fallowrc.json`);
      const { ignorePatterns } = yield* Schema.decodeEffect(FallowConfig)(text);
      expect(ignorePatterns.length).toBeGreaterThan(0);
      expect(unanchored(ignorePatterns)).toEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("give the full path of each single file in the lint and format rules", () => {
    const lint = config.lint?.ignorePatterns ?? [];
    const fmt = config.fmt?.ignorePatterns ?? [];
    expect(lint.length).toBeGreaterThan(0);
    expect(fmt.length).toBeGreaterThan(0);
    expect(unanchoredGitignore([...lint, ...fmt])).toEqual([]);
  });
});
