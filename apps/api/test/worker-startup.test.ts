/**
 * The start of the API Worker evaluates no module of the init. Cloudflare refuses a version whose
 * start takes more than 1 s of CPU time (cutover runbook, gap 11). The init loads on the first event.
 *
 * The test reads the sources as text. An import of an entry module from a test crosses the
 * `app-entry` boundary of fallow.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";

/** The modules that each start module may import statically: the start evaluates each of them. */
const START_IMPORTS: Record<string, ReadonlyArray<string>> = {
  "worker.ts": ["@alchemy.run/cloudflare", "effect/Effect", "./config/observability.ts"],
  "config/observability.ts": [],
};

/** The static value imports of a module. A type import and a dynamic import load nothing at start. */
const staticImports = (source: string): ReadonlyArray<string> =>
  Array.from(Str.matchAll(/^import\s+(?!type\s)[^;]*?from\s+"([^"]+)";/gms)(source), (match) =>
    String(match[1]),
  );

const sourceOf = (file: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const { readFile } = yield* Effect.promise(() => import("node:fs/promises"));
    return yield* Effect.promise(() =>
      readFile(new URL(`../src/${file}`, import.meta.url), "utf8"),
    );
  });

describe("the start of the API Worker", () => {
  it.effect.each(Rec.toEntries(START_IMPORTS))(
    "%s imports only the modules of the allowlist",
    ([file, allowed]) =>
      Effect.gen(function* () {
        expect(staticImports(yield* sourceOf(file))).toEqual(allowed);
      }),
  );

  it.effect("loads the init with a dynamic import", () =>
    Effect.gen(function* () {
      expect(yield* sourceOf("worker.ts")).toContain('import("./ApiRuntime.ts")');
    }),
  );
});
