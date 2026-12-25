/**
 * Tests for the local `isagentready/no-version-equality` oxlint rule.
 * Verifies that equality checks against `methodology202701` or `"2027-01"`
 * fail lint while `version-generation` lookups and non-equality uses pass.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import config from "../../../vite.config.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const pluginPath = fileURLToPath(new URL("../isagentready.ts", import.meta.url));

const OxlintConfig = Schema.fromJsonString(
  Schema.Struct({
    jsPlugins: Schema.Array(Schema.String),
    rules: Schema.Record(Schema.String, Schema.String),
  }),
);

interface LintResult {
  readonly exitCode: number;
  readonly output: string;
}

const lintSnippet = (
  source: string,
): Effect.Effect<LintResult, unknown, NodeServices.NodeServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "oxlint-no-version-equality-" });
      const configPath = path.join(dir, "oxlint.json");
      const samplePath = path.join(dir, "sample.ts");
      const configJson = yield* Schema.encodeEffect(OxlintConfig)({
        jsPlugins: [pluginPath],
        rules: { "isagentready/no-version-equality": "error" },
      });
      yield* fs.writeFileString(configPath, configJson);
      yield* fs.writeFileString(samplePath, source);
      const vpBin = path.join(root, "node_modules", ".bin", "vp");
      const handle = yield* spawner.spawn(
        ChildProcess.make(vpBin, ["lint", "-c", configPath, samplePath], { cwd: root }),
      );
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return { exitCode: Number(exitCode), output: `${stdout}${stderr}` };
    }),
  );

describe("isagentready/no-version-equality", () => {
  it("is enabled as error in root vite.config.ts and allowed in version-generation.ts and tests", () => {
    expect(config.lint?.rules?.["isagentready/no-version-equality"]).toBe("error");
    const overrides = config.lint?.overrides ?? [];
    expect(
      Arr.some(
        overrides,
        (override) =>
          override.files.includes("packages/scanner/src/version-generation.ts") &&
          override.rules?.["isagentready/no-version-equality"] === "off",
      ),
    ).toBe(true);
    expect(
      Arr.some(
        overrides,
        (override) =>
          override.files.includes("**/*.test.ts") &&
          override.rules?.["isagentready/no-version-equality"] === "off",
      ),
    ).toBe(true);
  });

  it.effect("flags === and !== against methodology202701", () =>
    Effect.gen(function* () {
      const expressions = [
        "version === methodology202701",
        "version !== methodology202701",
        "methodology202701 === version",
      ];
      const lines = Arr.map(
        expressions,
        (expr, i) => `export const c${i} = (): boolean => ${expr};`,
      );
      const result = yield* lintSnippet(
        `declare const version: string;\ndeclare const methodology202701: string;\n${Arr.join(lines, "\n")}\n`,
      );
      expect(result.exitCode).not.toBe(0);
      expect(Str.split("isagentready(no-version-equality)")(result.output).length - 1).toBe(
        expressions.length,
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('flags === and !== against "2027-01"', () =>
    Effect.gen(function* () {
      const expressions = [
        'version === "2027-01"',
        'version !== "2027-01"',
        '"2027-01" === version',
      ];
      const lines = Arr.map(
        expressions,
        (expr, i) => `export const c${i} = (): boolean => ${expr};`,
      );
      const result = yield* lintSnippet(
        `declare const version: string;\n${Arr.join(lines, "\n")}\n`,
      );
      expect(result.exitCode).not.toBe(0);
      expect(Str.split("isagentready(no-version-equality)")(result.output).length - 1).toBe(
        expressions.length,
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "flags future version identifiers and literals such as methodology202707 and 2027-07",
    () =>
      Effect.gen(function* () {
        const expressions = [
          "version === methodology202707",
          "version !== methodology202707",
          'version === "2027-07"',
          'version !== "2027-07"',
        ];
        const lines = Arr.map(
          expressions,
          (expr, i) => `export const c${i} = (): boolean => ${expr};`,
        );
        const result = yield* lintSnippet(
          `declare const version: string;\ndeclare const methodology202707: string;\n${Arr.join(lines, "\n")}\n`,
        );
        expect(result.exitCode).not.toBe(0);
        expect(Str.split("isagentready(no-version-equality)")(result.output).length - 1).toBe(
          expressions.length,
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("allows version-generation lookups and non-equality references", () =>
    Effect.gen(function* () {
      const result = yield* lintSnippet(
        `declare const version: string;\ndeclare const methodology202701: string;\ndeclare const isHeadlineVersion: (v: string) => boolean;\nexport const ok = isHeadlineVersion(version);\nexport const meta = { version: methodology202701, literal: "2027-01" };\n`,
      );
      expect(result.exitCode).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
