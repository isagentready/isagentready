/**
 * Tests for the local `isagentready/no-raw-cause-log` oxlint rule.
 * Verifies that raw `cause` log annotations fail lint while structured
 * `causeLogFields(cause)` spreads pass.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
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
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "oxlint-no-raw-cause-" });
      const configPath = path.join(dir, "oxlint.json");
      const samplePath = path.join(dir, "sample.ts");
      const configJson = yield* Schema.encodeEffect(OxlintConfig)({
        jsPlugins: [pluginPath],
        rules: { "isagentready/no-raw-cause-log": "error" },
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

describe("isagentready/no-raw-cause-log", () => {
  it("is enabled as error in root vite.config.ts", () => {
    expect(config.lint?.rules?.["isagentready/no-raw-cause-log"]).toBe("error");
  });

  it.effect("flags Effect.annotateLogs({ cause })", () =>
    Effect.gen(function* () {
      const result = yield* lintSnippet(
        `declare const Effect: { annotateLogs: (fields: Record<string, unknown>) => unknown };\ndeclare const cause: unknown;\nEffect.annotateLogs({ cause });\n`,
      );
      expect(result.exitCode).not.toBe(0);
      expect(result.output).toContain("no-raw-cause-log");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("flags Effect.annotateLogs({ scanId, cause })", () =>
    Effect.gen(function* () {
      const result = yield* lintSnippet(
        `declare const Effect: { annotateLogs: (fields: Record<string, unknown>) => unknown };\ndeclare const scanId: string;\ndeclare const cause: unknown;\nEffect.annotateLogs({ scanId, cause });\n`,
      );
      expect(result.exitCode).not.toBe(0);
      expect(result.output).toContain("no-raw-cause-log");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect('flags Effect.annotateLogs("cause", cause)', () =>
    Effect.gen(function* () {
      const result = yield* lintSnippet(
        `declare const Effect: { annotateLogs: (key: string, value: unknown) => unknown };\ndeclare const cause: unknown;\nEffect.annotateLogs("cause", cause);\n`,
      );
      expect(result.exitCode).not.toBe(0);
      expect(result.output).toContain("no-raw-cause-log");
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("allows Effect.annotateLogs({ ...causeLogFields(cause) })", () =>
    Effect.gen(function* () {
      const result = yield* lintSnippet(
        `declare const Effect: { annotateLogs: (fields: Record<string, unknown>) => unknown };\ndeclare const causeLogFields: (c: unknown) => Record<string, string>;\ndeclare const scanId: string;\ndeclare const cause: unknown;\nEffect.annotateLogs({ ...causeLogFields(cause) });\nEffect.annotateLogs({ scanId, ...causeLogFields(cause) });\n`,
      );
      expect(result.exitCode).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
