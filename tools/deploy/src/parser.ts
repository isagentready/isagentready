/**
 * Loads `oxc-parser` only in the steps that parse code: the inventory scope and the API bundle
 * check. The parser has an optional native binding for each platform. When that binding is
 * missing, the parser fails at load. A static import then stops the entry before Alchemy starts
 * (public issue #15). With this loader, only the step that needs the parser fails.
 */
import * as Effect from "effect/Effect";
import type * as OxcParser from "oxc-parser";
import { DeployError } from "./plan.ts";

/** The parse function of `oxc-parser`. */
export type Parse = typeof OxcParser.parseSync;

/** The parse function, or a deploy error that names the step and the load failure. */
export const loadParser = (step: string): Effect.Effect<Parse, DeployError> =>
  Effect.tryPromise({
    try: () => import("oxc-parser").then((parser) => parser.parseSync),
    catch: (cause) =>
      new DeployError({
        message: `${step}: oxc-parser does not load (${cause instanceof Error ? cause.message : String(cause)}). Run pnpm install for this platform.`,
      }),
  });
