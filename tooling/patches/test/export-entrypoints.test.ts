/**
 * The smaller entrypoint of one export in `patches/alchemy@2.0.0-beta.87.patch`. Before the patch,
 * the first call to a Durable Object in a new isolate ran the init of the whole Worker. With
 * `exportEntrypoints`, a class can name an entrypoint with fewer modules.
 */
import { getWorkerExport } from "alchemy/Workers/Worker";
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";

/** An entrypoint with these exports. `runs` counts its inits. */
const entrypointOf = (
  exports: Readonly<Record<string, string>>,
): { readonly entrypoint: Effect.Effect<unknown>; readonly runs: () => number } => {
  let runs = 0;
  const entrypoint = Effect.sync(() => {
    runs += 1;
    return { RuntimeContext: { exports: Effect.succeed(exports) } };
  });
  return { entrypoint, runs: () => runs };
};

const resolve = (entrypoint: object, exportName: string): Effect.Effect<unknown> =>
  Effect.promise(() =>
    getWorkerExport(
      { entrypoint, stack: { name: "patches", stage: "test" }, exportName },
      { platform: SecureRandom.layerWebCrypto, env: Effect.succeed({}) },
    ).build(() => undefined),
  ).pipe(Effect.map((built) => built.export));

describe("exportEntrypoints", () => {
  it.effect("runs only the smaller init for a class that names one", () =>
    Effect.gen(function* () {
      const small = entrypointOf({ Counter: "small counter", Lease: "small lease" });
      const whole = entrypointOf({ Counter: "whole counter", default: "whole default" });
      const entrypoint = Object.assign(whole.entrypoint, {
        exportEntrypoints: { Counter: small.entrypoint, Lease: small.entrypoint },
      });

      expect(yield* resolve(entrypoint, "Counter")).toBe("small counter");
      expect(yield* resolve(entrypoint, "Lease")).toBe("small lease");
      expect([small.runs(), whole.runs()]).toEqual([1, 0]);

      expect(yield* resolve(entrypoint, "default")).toBe("whole default");
      expect([small.runs(), whole.runs()]).toEqual([1, 1]);
    }),
  );

  it.effect("ignores a name that `exportEntrypoints` only inherits", () =>
    Effect.gen(function* () {
      const whole = entrypointOf({ toString: "whole export" });
      const entrypoint = Object.assign(whole.entrypoint, { exportEntrypoints: {} });
      expect(yield* resolve(entrypoint, "toString")).toBe("whole export");
    }),
  );

  it.effect("runs the init of the Worker for each export without an entrypoint of its own", () =>
    Effect.gen(function* () {
      const whole = entrypointOf({ Counter: "whole counter" });
      expect(yield* resolve(whole.entrypoint, "Counter")).toBe("whole counter");
      expect(whole.runs()).toBe(1);
    }),
  );
});
