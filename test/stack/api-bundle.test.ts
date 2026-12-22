/**
 * The API Worker bundle through Alchemy's Cloudflare `WorkerBundle` with and without Fallow Cloud
 * coverage. The file deploys no stack.
 *
 * Verifies that enabling `fallowCoveragePlugin` on the real Effect Worker virtual entry:
 * - Keeps `ApiRuntime-*.js` behind a dynamic `import()` from `worker.js` (issue #242).
 * - Dead-code-eliminates `workerCoverage.ts` via `__ALCHEMY_RUNTIME__` so workerd never imports
 *   or runs deploy-time coverage build logic or `oxc-coverage-instrument`.
 * - Embeds Istanbul counters when coverage keys are set and omits them otherwise.
 * - Produces the same bundle hash after Alchemy's `stripEffects` diff pass.
 *
 * Verifies also that the classes in `Api.exportEntrypoints` start without `ApiRuntime-*.js`
 * (docs/architecture/object-cold-start.md).
 */
import {
  WorkerBundle,
  workerBundleOptions,
} from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { stripEffects } from "alchemy/Diff";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { fileURLToPath } from "node:url";
import { workerCoverageBuild } from "../../apps/api/src/config/workerCoverage.ts";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ENTRY = `${REPO_ROOT}apps/api/src/${"worker.ts"}`;
const SHA = "0123456789abcdef0123456789abcdef01234567";

const offBuild = workerCoverageBuild({});
const onBuild = workerCoverageBuild({
  FALLOW_INGEST_KEY: "fallow_srv_k1_lane-test-value",
  FALLOW_COMMIT_SHA: SHA,
});

const bundleApi = (config: typeof onBuild) =>
  Effect.flatMap(WorkerBundle, (bundler) =>
    bundler.build(
      workerBundleOptions({
        id: "Api",
        props: { main: ENTRY, ...config },
        compatibility: { date: "2026-04-01", flags: ["nodejs_compat"] },
        stack: { name: "isagentready", stage: "bundle-test" },
      }),
    ),
  ).pipe(
    Effect.map(({ files, hash }) => ({
      hash,
      files: Arr.map(
        Arr.filter(files, (file) => !Str.endsWith(".map")(file.path)),
        (file) => ({
          name: file.path,
          source:
            typeof file.content === "string"
              ? file.content
              : new TextDecoder().decode(file.content),
        }),
      ),
    })),
    Effect.provide(NodeServices.layer),
  );

const assertLazyInitSplit = (
  files: ReadonlyArray<{ readonly name: string; readonly source: string }>,
): { readonly entrySource: string; readonly runtimeSource: string } => {
  const entry = Arr.findFirst(files, (file) => file.name === "worker.js");
  const runtime = Arr.findFirst(files, (file) => Str.startsWith("ApiRuntime-")(file.name));
  expect(entry._tag).toBe("Some");
  expect(runtime._tag).toBe("Some");
  const entrySource = entry._tag === "Some" ? entry.value.source : "";
  const runtimeName = runtime._tag === "Some" ? runtime.value.name : "";
  const runtimeSource = runtime._tag === "Some" ? runtime.value.source : "";
  const escaped = Str.replaceAll(".", "\\.")(runtimeName);
  expect(entrySource).toMatch(new RegExp(`import\\(["'\`]\\./${escaped}["'\`]\\)`));
  expect(entrySource).not.toMatch(new RegExp(`from\\s*["'\`]\\./${escaped}["'\`]`));
  for (const file of files) {
    expect(file.name).not.toContain("workerCoverage");
    expect(file.source).not.toContain("workerCoverageBuild");
    expect(file.source).not.toContain("oxc-coverage-instrument.darwin");
  }
  return { entrySource, runtimeSource };
};

interface BundleFile {
  readonly name: string;
  readonly source: string;
}

/** The files that load with `name`: the file and each static import below it. */
const loadedWith = (
  files: ReadonlyArray<BundleFile>,
  name: string,
  seen: ReadonlyArray<string> = [],
): ReadonlyArray<string> => {
  const file = Arr.findFirst(files, (candidate) => candidate.name === name);
  if (file._tag === "None" || Arr.contains(seen, name)) {
    return seen;
  }
  const imports = Arr.map(
    Arr.fromIterable(
      Str.matchAll(/(?:from|import)\s*["'`]\.\/([^"'`]+\.js)["'`]/g)(file.value.source),
    ),
    (match) => match[1] ?? "",
  );
  const start: ReadonlyArray<string> = Arr.append(seen, name);
  return Arr.reduce(imports, start, (all, next) => loadedWith(files, next, all));
};

describe("the start of the light Durable Objects", () => {
  it.effect(
    "loads each class of `exportEntrypoints` without the modules of the HTTP API",
    () =>
      Effect.gen(function* () {
        const { files } = yield* bundleApi(offBuild);
        const entry = Arr.findFirst(files, (file) => Str.startsWith("ObjectRuntime-")(file.name));
        const loaded = loadedWith(files, entry._tag === "Some" ? entry.value.name : "");
        expect(loaded.length).toBeGreaterThan(1);
        expect(Arr.filter(loaded, Str.startsWith("ApiRuntime-"))).toEqual([]);

        const source = Arr.join(
          Arr.map(
            Arr.filter(files, (file) => Arr.contains(loaded, file.name)),
            (file) => file.source,
          ),
          "\n",
        );
        const worker = Arr.findFirst(files, (file) => file.name === "worker.js");
        const listed = /exportEntrypoints\s*=\s*\{([^}]*)\}/.exec(
          worker._tag === "Some" ? worker.value.source : "",
        );
        const classNames = Arr.map(
          Arr.fromIterable(Str.matchAll(/(\w+)\s*:/g)(listed?.[1] ?? "")),
          (match) => match[1] ?? "",
        );
        expect(classNames).toContain("ScanQuotaCounter");
        for (const className of classNames) {
          expect(source).toMatch(new RegExp(`\\(["'\`]${className}["'\`]`));
        }
      }),
    120_000,
  );
});

describe("the API Worker bundle with coverage", () => {
  it.effect(
    "preserves the lazy ApiRuntime import, drops workerCoverage via __ALCHEMY_RUNTIME__, and keeps hash parity after stripEffects",
    () =>
      Effect.gen(function* () {
        const applied = yield* bundleApi(onBuild);
        const compared = yield* bundleApi(stripEffects(onBuild));
        expect(compared.hash).toBe(applied.hash);

        const { runtimeSource } = assertLazyInitSplit(applied.files);
        expect(runtimeSource).toContain("statementMap");
        expect(runtimeSource).toContain("apps/api/src/ApiRuntime.ts");
      }),
    120_000,
  );

  it.effect(
    "adds no counters, drops workerCoverage, and keeps the lazy ApiRuntime import when coverage keys are absent",
    () =>
      Effect.gen(function* () {
        const built = yield* bundleApi(offBuild);
        assertLazyInitSplit(built.files);
        for (const file of built.files) {
          expect(file.source).not.toContain("apps/api/src/ApiRuntime.ts");
          expect(file.source).not.toContain("statementMap");
        }
      }),
    120_000,
  );
});
