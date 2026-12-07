/**
 * Downloads the Clash Display files to `.cache/fonts/clash-display/` and checks their SHA-256:
 *
 *     node tooling/fonts/fetch-fonts.ts
 *
 * `pnpm install` runs it (the `prepare` script of the root package). When the files are in the
 * cache with the correct hashes, it does no download. When the download fails or a hash differs,
 * it exits with status 1 and a message.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { CLASH_DISPLAY_DIRECTORY, describeError, ensureClashDisplay } from "./clash-display.ts";

const program = ensureClashDisplay().pipe(
  Effect.tap((result) =>
    Effect.log(
      result === "cached"
        ? `Clash Display: the files in ${CLASH_DISPLAY_DIRECTORY} are current`
        : `Clash Display: downloaded the files to ${CLASH_DISPLAY_DIRECTORY}`,
    ),
  ),
  Effect.catch((error) =>
    Effect.logError(describeError(error)).pipe(
      Effect.andThen(
        Effect.sync(() => {
          process.exitCode = 1;
        }),
      ),
    ),
  ),
);

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)));
