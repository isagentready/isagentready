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
 * Verifies also that the small init registers the classes in `Api.exportEntrypoints` and loads no
 * module of the HTTP API (docs/architecture/object-cold-start.md).
 */
import {
  WorkerBundle,
  workerBundleOptions,
} from "@alchemy.run/cloudflare/Workers/Sources/Rolldown";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { stripEffects } from "alchemy/Diff";
import { getWorkerExport } from "alchemy/Workers/Worker";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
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
    Effect.map(({ files, hash }) => {
      const texts = Arr.map(files, (file) => ({
        name: file.path,
        source:
          typeof file.content === "string" ? file.content : new TextDecoder().decode(file.content),
      }));
      return {
        hash,
        files: Arr.filter(texts, (file) => !Str.endsWith(".map")(file.name)),
        maps: Arr.filter(texts, (file) => Str.endsWith(".map")(file.name)),
      };
    }),
    Effect.provide(NodeServices.layer),
  );

const offBundle = Effect.runSync(Effect.cached(bundleApi(offBuild)));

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
    expect(file.source).not.toContain("@fallow-cli/instrument");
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

const SourceMap = Schema.fromJsonString(Schema.Struct({ sources: Schema.Array(Schema.String) }));

/**
 * The modules that the small init must not load: the folders of the HTTP API, and each workspace
 * package except the progress messages. A module in a chunk that both inits share counts too.
 */
const HTTP_API_MODULE =
  /(?:^|\/)src\/(?:ApiRuntime\.ts|(?:a2a|badge|discovery|favicon|http|mcp|monitoringWeb|pages|scanPage)\/)|(?:^|\/)packages\/(?!scan-progress\/)/;

const Entrypoints = Schema.Record(Schema.String, Schema.Unknown);

describe("the start of the light Durable Objects", () => {
  it.effect(
    "loads no module of the HTTP API, also not in a shared chunk",
    () =>
      Effect.gen(function* () {
        const { files, maps } = yield* offBundle;
        const entry = Arr.findFirst(files, (file) => Str.startsWith("ObjectRuntime-")(file.name));
        const loaded = loadedWith(files, entry._tag === "Some" ? entry.value.name : "");
        const sources = yield* Effect.forEach(
          Arr.filter(maps, (map) => Arr.contains(loaded, Str.replace(/\.map$/, "")(map.name))),
          (map) => Schema.decodeEffect(SourceMap)(map.source),
        ).pipe(Effect.map(Arr.flatMap((map) => map.sources)));

        expect(Arr.some(sources, Str.endsWith("src/ScanQuotaCounter.ts"))).toBe(true);
        expect(
          Arr.filter(
            sources,
            (source) => HTTP_API_MODULE.test(source) && !/node_modules/.test(source),
          ),
        ).toEqual([]);
      }),
    120_000,
  );

  it.effect("registers the same classes as `exportEntrypoints` names", () =>
    Effect.gen(function* () {
      // `ENTRY` is a variable: a static import crosses the `app-entry` boundary of fallow.
      const module: { readonly default: object } = yield* Effect.promise(() => import(ENTRY));
      const exportEntrypoints = yield* Schema.decodeUnknownEffect(Entrypoints)(
        Reflect.get(module.default, "exportEntrypoints"),
      );
      const classNames = Arr.sort(Rec.keys(exportEntrypoints), Order.String);
      expect(classNames).toContain("ScanQuotaCounter");
      // Each class finds its own namespace in the environment. The test calls none of them.
      const env = Rec.map(exportEntrypoints, () => ({ getByName: () => ({}) }));

      for (const exportName of classNames) {
        const built = yield* Effect.promise(() =>
          getWorkerExport(
            {
              entrypoint: module.default,
              stack: { name: "isagentready", stage: "bundle-test" },
              exportName,
            },
            { platform: NodeServices.layer, env: Effect.succeed(env) },
          ).build(() => undefined),
        );
        const registered = yield* built.runtimeContext.exports;
        expect(built.export).toMatchObject({ kind: "durableObject" });
        expect(
          Arr.sort(
            Arr.filter(Rec.keys(registered), (name) => name !== "default"),
            Order.String,
          ),
        ).toEqual(classNames);
      }
    }),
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
        const built = yield* offBundle;
        assertLazyInitSplit(built.files);
        for (const file of built.files) {
          expect(file.source).not.toContain("apps/api/src/ApiRuntime.ts");
          expect(file.source).not.toContain("statementMap");
        }
      }),
    120_000,
  );
});
