import { describe, expect, it } from "@effect/vitest";
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { compareContract, declaredItems, readContract, readNames } from "../src/Contract.ts";

/** The repository root, three folders above this test. */
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

describe("the configuration contract of .env.schema", () => {
  it.effect("declares every name that the code reads, and only those", () =>
    Effect.gen(function* () {
      expect(yield* readContract(ROOT)).toEqual({
        undeclared: [],
        unread: [],
        unknownInStageFiles: [],
        hidden: [],
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when a source reads a name that the schema misses", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${root}/apps/demo/src`, { recursive: true });
      for (const top of ["packages", "lib", "tools", "tooling"]) {
        yield* fs.makeDirectory(`${root}/${top}`, { recursive: true });
      }
      yield* fs.writeFileString(
        `${root}/apps/demo/src/worker.ts`,
        `export const a = (env: Env): string => env.MISSING_NAME;`,
      );
      yield* fs.writeFileString(`${root}/alchemy.run.ts`, "");
      yield* fs.writeFileString(`${root}/.env.schema`, "# @type=string\nSTALE_NAME=\n");
      yield* fs.writeFileString(`${root}/.env.preview`, "");
      yield* fs.writeFileString(`${root}/.env.production`, "");
      expect(yield* readContract(root)).toEqual({
        undeclared: ["MISSING_NAME"],
        unread: ["STALE_NAME"],
        unknownInStageFiles: [],
        hidden: [],
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "fails when stage files are missing without .public-export, and skips them with it",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped();
        for (const top of ["apps", "packages", "lib", "tools", "tooling"]) {
          yield* fs.makeDirectory(`${root}/${top}`, { recursive: true });
        }
        yield* fs.writeFileString(`${root}/alchemy.run.ts`, "");
        yield* fs.writeFileString(`${root}/.env.schema`, "");

        const withoutMarker = yield* Effect.exit(readContract(root));
        expect(withoutMarker._tag).toBe("Failure");

        yield* fs.writeFileString(`${root}/.public-export`, "marker\n");
        expect(yield* readContract(root)).toEqual({
          undeclared: [],
          unread: [],
          unknownInStageFiles: [],
          hidden: [],
        });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("compareContract", () => {
  it("reports a name that the code reads and the schema misses, and the reverse", () => {
    const schema = declaredItems(`
# @type=string
USED_NAME=
# @type=string
STALE_NAME=
# @type=url @tag(elixir)
ELIXIR_ONLY=
`);
    const read = readNames(`import * as Config from "effect/Config";
const a = Config.String("USED_NAME");
const b = Config.Redacted("NEW_NAME");
const c = process.env.OTHER_NAME;`);
    expect(compareContract({ schema, read, stageFiles: ["USED_NAME", "TYPO_NAME"] })).toEqual({
      undeclared: ["NEW_NAME", "OTHER_NAME"],
      unread: ["STALE_NAME"],
      unknownInStageFiles: ["TYPO_NAME"],
      hidden: [],
    });
  });

  // `varlock run` removes each `@internal` item from the environment of the command. A name that
  // the code reads must therefore not be `@internal`: the code would never see its value. On
  // 2026-12-05 the deploy of `prd` stopped for that reason, because `ISAGENTREADY_ENV` was
  // `@internal`.
  it("reports a name that the code reads and the schema marks @internal", () => {
    const schema = declaredItems(`
# @type=enum(development, production) @internal
STAGE_NAME=development
# @type=string @sensitive @internal
TOOL_TOKEN=
`);
    expect(compareContract({ schema, read: ["STAGE_NAME"], stageFiles: [] })).toEqual({
      undeclared: [],
      unread: [],
      unknownInStageFiles: [],
      hidden: ["STAGE_NAME"],
    });
  });

  it("finds a name that a Worker reads from its env", () => {
    expect(
      readNames(`export const secret = (env: Env): string => env.INTERNAL_API_SECRET ?? "";`),
    ).toEqual(["INTERNAL_API_SECRET"]);
  });

  it("finds a name in a constant only in a file that reads configuration", () => {
    expect(
      readNames(`import * as Config from "effect/Config";
const NAMES = { links: "MONITORING_LINK_KEYS" };`),
    ).toEqual(["MONITORING_LINK_KEYS"]);
    expect(readNames(`const status = "SQLITE_ERROR";`)).toEqual([]);
  });
});
