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
import * as Result from "effect/Result";
import * as Str from "effect/String";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The source folders that a tool loads in Node. */
const NODE_SOURCES = ["packages", "lib", "tools", "apps/scan-runner/src"];

const isSource = (path: string): boolean =>
  /\.[cm]?ts$/.test(path) &&
  !Str.endsWith(".d.ts")(path) &&
  !Str.includes("node_modules/")(path) &&
  !Str.includes("/test/")(path);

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
          const paths = yield* fs.readDirectory(`${ROOT}${folder}`, { recursive: true });
          for (const path of Arr.filter(paths, (entry) => isSource(`${folder}/${entry}`))) {
            sources.push([
              `${folder}/${path}`,
              yield* fs.readFileString(`${ROOT}${folder}/${path}`),
            ]);
          }
        }
        expect(sources.length).toBeGreaterThan(100);
        expect(unstrippable(sources)).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    60_000,
  );
});
