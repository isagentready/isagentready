/**
 * `pnpm scan`, `pnpm parity:scan` and the other command-line tools run their TypeScript sources
 * directly in Node, which only strips the types. Syntax that needs a transform (a parameter
 * property, an `enum`, a `namespace`) stops each tool at its first import. The Vitest runs do not
 * show it, because Vite transforms the sources.
 */
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Str from "effect/String";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The source folders that a tool loads in Node. */
const NODE_SOURCES = ["packages", "lib", "tools", "apps/scan-runner/src"];

const SKIPPED_DIRS = new Set(["node_modules", "test", ".output", "dist"]);

const isSource = (path: string): boolean => /\.[cm]?ts$/.test(path) && !Str.endsWith(".d.ts")(path);

const collectSourcePaths = (
  fs: FileSystem.FileSystem,
  absDir: string,
  relDir: string,
): Effect.Effect<ReadonlyArray<string>, PlatformError> =>
  Effect.gen(function* () {
    const entries = yield* fs.readDirectory(absDir);
    const results: Array<string> = [];
    for (const name of entries) {
      if (SKIPPED_DIRS.has(name)) {
        continue;
      }
      const absPath = `${absDir}/${name}`;
      const relPath = `${relDir}/${name}`;
      const info = yield* fs.stat(absPath);
      if (info.type === "Directory") {
        results.push(...(yield* collectSourcePaths(fs, absPath, relPath)));
      } else if (isSource(name)) {
        results.push(relPath);
      }
    }
    return results;
  });

/** The sources that Node cannot strip, with the error code of Node. */
const unstrippable = (sources: ReadonlyArray<readonly [string, string]>): ReadonlyArray<string> =>
  Arr.flatMap(sources, ([path, code]) =>
    Result.isFailure(Result.try(() => stripTypeScriptTypes(code, { mode: "strip" }))) ? [path] : [],
  );

describe("the sources that Node runs", () => {
  it("finds a parameter property, which Node cannot strip", () => {
    expect(
      unstrippable([
        ["fails.ts", "export class A { constructor(readonly a: string) {} }"],
        [
          "passes.ts",
          "export class B { readonly b: string; constructor(b: string) { this.b = b; } }",
        ],
      ]),
    ).toEqual(["fails.ts"]);
  });

  it.effect(
    "hold no syntax that needs a transform",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const sources: Array<readonly [string, string]> = [];
        for (const folder of NODE_SOURCES) {
          const paths = yield* collectSourcePaths(fs, `${ROOT}${folder}`, folder);
          for (const path of paths) {
            sources.push([path, yield* fs.readFileString(`${ROOT}${path}`)]);
          }
        }
        expect(sources.length).toBeGreaterThan(100);
        expect(unstrippable(sources)).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );
});
