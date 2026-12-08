import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { instrumentsPath, istanbulPlugin } from "../src/IstanbulPlugin.ts";

const root = "/repo";
const plugin = istanbulPlugin(root);

const transform = (code: string, id: string) =>
  Effect.promise(() => plugin.transform.handler(code, id));

/** The call count of the first function of one file in the global coverage object. */
const firstFunctionCount = (path: string): unknown => {
  const coverage: unknown = Reflect.get(globalThis, "__coverage__");
  const entry: unknown =
    typeof coverage === "object" && coverage !== null ? Reflect.get(coverage, path) : undefined;
  const counts: unknown =
    typeof entry === "object" && entry !== null ? Reflect.get(entry, "f") : undefined;
  return typeof counts === "object" && counts !== null ? Reflect.get(counts, "0") : undefined;
};

describe("istanbulPlugin", () => {
  it.effect("counts the calls of a function under the root-relative path", () =>
    Effect.gen(function* () {
      const path = "packages/sample/src/counted.ts";
      const result = yield* transform(
        "export const twice = (value) => value * 2;\n",
        `${root}/${path}`,
      );
      expect(result).not.toBeNull();
      expect(result?.code).not.toContain(`${root}/`);
      const module: unknown = yield* Effect.promise(
        () => import(`data:text/javascript,${encodeURIComponent(result?.code ?? "")}`),
      );
      const twice: unknown = typeof module === "object" ? Reflect.get(module ?? {}, "twice") : null;
      expect(firstFunctionCount(path)).toBe(0);
      if (typeof twice === "function") {
        twice(1);
        twice(2);
      }
      expect(firstFunctionCount(path)).toBe(2);
    }),
  );

  it.effect("leaves a file outside the root, a dependency and a query id unchanged", () =>
    Effect.gen(function* () {
      const code = "export const value = 1;\n";
      expect(yield* transform(code, "/elsewhere/apps/a/src/a.ts")).toBeNull();
      expect(yield* transform(code, "/repository/apps/a/src/a.ts")).toBeNull();
      expect(yield* transform(code, `${root}/node_modules/dep/src/a.ts`)).toBeNull();
      expect(yield* transform(code, `${root}/apps/a/src/a.ts?raw`)).toBeNull();
    }),
  );
});

describe("instrumentsPath", () => {
  it("selects the source files of apps, packages and lib", () => {
    expect(instrumentsPath("apps/scan-runner/src/runtime.ts")).toBe(true);
    expect(instrumentsPath("packages/scanner/src/scanner.ts")).toBe(true);
    expect(instrumentsPath("lib/outbound-transport/src/Resolver.ts")).toBe(true);
    expect(instrumentsPath("packages/ui/src/core/button.tsx")).toBe(true);
  });

  it("skips tests, stories, fixtures, declarations, dependencies and other folders", () => {
    expect(instrumentsPath("packages/ui/src/core/button.stories.tsx")).toBe(false);
    expect(instrumentsPath("packages/scanner/src/example.stories.ts")).toBe(false);
    expect(instrumentsPath("packages/scanner/test/scanner.test.ts")).toBe(false);
    expect(instrumentsPath("packages/scanner/src/scanner.test.ts")).toBe(false);
    expect(instrumentsPath("apps/scan-runner/src/fixtures/sites.ts")).toBe(false);
    expect(instrumentsPath("apps/api/src/wasm.d.ts")).toBe(false);
    expect(instrumentsPath("apps/web/node_modules/react/index.ts")).toBe(false);
    expect(instrumentsPath("tooling/fonts/vite-plugin.ts")).toBe(false);
    expect(instrumentsPath("alchemy.run.ts")).toBe(false);
    expect(instrumentsPath("packages/scanner/src/scanner.js")).toBe(false);
    expect(instrumentsPath("packages/rendering/src/font-data.ts")).toBe(false);
  });
});
