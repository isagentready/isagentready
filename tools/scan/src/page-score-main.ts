/** The entry of `pnpm page-score:measure`. See `page-score-command.ts`. */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import { pageScoreCommand } from "./page-score-command.ts";

const program = Command.run(pageScoreCommand, { version: "1.0.0" }).pipe(
  Effect.catchTag("@isagentready/scan-tool/PageScoreUsageError", (error) =>
    Effect.flatMap(Console.error(error.message), () =>
      Effect.sync(() => {
        process.exitCode = 2;
      }),
    ),
  ),
  Effect.provide(NodeServices.layer),
);

NodeRuntime.runMain(program);
