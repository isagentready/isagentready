/**
 * The entry of `pnpm parity:scan`. See `command.ts`. A stop before the
 * comparison (no recordings, a report path in the repository) exits with
 * code 2.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { Command } from "effect/cli";
import { parityScanCommand } from "./command.ts";

const program = Command.run(parityScanCommand, { version: "1.0.0" }).pipe(
  Effect.catchTag("@isagentready/parity/ParityUsageError", (error) =>
    Effect.flatMap(Console.error(error.message), () =>
      Effect.sync(() => {
        process.exitCode = 2;
      }),
    ),
  ),
  Effect.provide(NodeServices.layer),
);

NodeRuntime.runMain(program);
