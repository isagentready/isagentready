/**
 * The entry of `pnpm scan`. See `command.ts`. A scan without a result exits
 * with code 1 and prints its reason.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import { nodeScanCommand } from "./command.ts";

const program = Command.run(nodeScanCommand, { version: "1.0.0" }).pipe(
  Effect.catchTag("@isagentready/scan-tool/ScanCommandError", (error) =>
    Effect.flatMap(Console.error(error.message), () =>
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  ),
  Effect.provide(NodeServices.layer),
);

NodeRuntime.runMain(program);
