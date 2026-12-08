/**
 * A build plugin that adds Istanbul function counters to the source files of the repository, for
 * the runtime coverage of Fallow Cloud. Rolldown and Vite accept the plugin.
 *
 * - The plugin instruments only `.ts`, `.tsx` and `.mts` files below `apps/`, `packages/` and
 *   `lib/` of the root. It skips dependencies, tests, stories, fixtures and declaration files.
 * - The counters use the path relative to the root, for example `packages/scanner/src/x.ts`.
 *   The static inventory of `fallow coverage upload-inventory` uses the same paths, so the
 *   coverage needs no source map. No absolute path of the build machine reaches the bundle.
 * - The instrumenter is a native module. The plugin loads it at the first transform, so a bundle
 *   that contains the plugin code but does not run it needs no instrumenter.
 * - The bundlers give POSIX paths on the machines that deploy (macOS and Linux).
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";

/** The result of one transform: the instrumented code and its source map. */
type Instrumented = { readonly code: string; readonly map: string };

/** The plugin shape that Rolldown and Vite accept. */
export type IstanbulPlugin = {
  readonly name: string;
  readonly transform: {
    readonly filter: { readonly id: RegExp };
    readonly handler: (code: string, id: string) => Promise<Instrumented | null>;
  };
};

const SOURCE_FILE = /\.(?:ts|tsx|mts)$/;
const TEST_FILE = /\.(?:test|spec|stories)\.[mc]?tsx?$/;
const SOURCE_ROOTS = ["apps/", "packages/", "lib/"];
const SKIPPED_PARTS = ["/node_modules/", "/test/", "/tests/", "/__tests__/", "/fixtures/"];
/** Generated git-ignored data modules that carry no hand-written functions. */
const SKIPPED_FILES = new Set(["packages/rendering/src/font-data.ts"]);

/** The path of `id` relative to `root`, or null for a file outside `root` or a module query. */
const relativePath = (root: string, id: string): string | null => {
  const prefix = Str.endsWith("/")(root) ? root : `${root}/`;
  return Str.startsWith(prefix)(id) && !Str.includes("?")(id) ? Str.slice(prefix.length)(id) : null;
};

/** Whether the plugin instruments the file at the root-relative `path`. */
export const instrumentsPath = (path: string): boolean =>
  SOURCE_FILE.test(path) &&
  !Str.endsWith(".d.ts")(path) &&
  !TEST_FILE.test(path) &&
  !SKIPPED_FILES.has(path) &&
  Arr.some(SOURCE_ROOTS, (prefix) => Str.startsWith(prefix)(path)) &&
  !Arr.some(SKIPPED_PARTS, (part) => Str.includes(part)(`/${path}`));

/** Instruments one file, or gives null for a file that the plugin skips. */
const instrumentFile = (
  root: string,
  code: string,
  id: string,
): Effect.Effect<Instrumented | null> => {
  const path = relativePath(root, id);
  if (path === null || !instrumentsPath(path)) {
    return Effect.succeed(null);
  }
  // A parse failure is a defect: the build stops, so no deploy has a part without counters.
  return Effect.promise(() => import("oxc-coverage-instrument")).pipe(
    Effect.map(({ instrument }) => {
      const result = instrument(code, path, { sourceMap: true });
      return { code: result.code, map: result.sourceMap ?? "" };
    }),
  );
};

/** The plugin for the source files below `root`, the root of the repository. */
export const istanbulPlugin = (root: string): IstanbulPlugin => ({
  name: "isagentready:istanbul",
  transform: {
    filter: { id: SOURCE_FILE },
    handler: (code, id) => Effect.runPromise(instrumentFile(root, code, id)),
  },
});
