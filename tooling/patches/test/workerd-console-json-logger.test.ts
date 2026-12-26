/**
 * The workerd logger patch in `patches/alchemy@2.0.0-beta.87.patch`. Before the patch, Alchemy
 * installed `Logger.consolePretty()`, which adds ANSI color codes and formats logs across multiple
 * lines. Cloudflare Workers Logs parse single-line JSON cleanly, so the patch installs
 * `Logger.consoleJson`.
 */
import { workerdBuildOptions } from "alchemy/Workers/Workerd/WorkerBridge";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as TestConsole from "effect/testing/TestConsole";

const decodeJson = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown));

describe("workerdBuildOptions logger", () => {
  it.effect("provides single-line JSON logging instead of ANSI pretty output", () =>
    Effect.gen(function* () {
      yield* Effect.logInfo("worker.tick").pipe(
        Effect.annotateLogs({ route: "/health", status: 200 }),
        Effect.provide(workerdBuildOptions.platform),
      );
      const lines = yield* TestConsole.logLines;
      expect(lines).toHaveLength(1);
      const line = typeof lines[0] === "string" ? lines[0] : "";
      expect(line).not.toContain("\u001b[");
      const decoded = decodeJson(line);
      expect(Result.isSuccess(decoded)).toBe(true);
      if (Result.isSuccess(decoded)) {
        expect(decoded.success).toMatchObject({
          level: "INFO",
          message: "worker.tick",
          annotations: { route: "/health", status: 200 },
        });
      }
    }),
  );

  it.effect("registers consoleJson in Logger.CurrentLoggers", () =>
    Effect.gen(function* () {
      const loggers = yield* Effect.service(Logger.CurrentLoggers).pipe(
        Effect.provide(workerdBuildOptions.platform),
      );
      expect(loggers.has(Logger.consoleJson)).toBe(true);
    }),
  );
});
