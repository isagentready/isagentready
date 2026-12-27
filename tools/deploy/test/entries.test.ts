/**
 * The entries of `stack-deploy` and `stack-destroy` refuse a stage that does not match
 * `ISAGENTREADY_ENV` before Alchemy starts. A stand-in `alchemy` on the PATH records each call,
 * so the test proves that no refused command reaches Alchemy. After a deploy, the entry reads the
 * stack outputs and checks `/health/detailed` of a stand-in Website Worker.
 */
import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { argumentsFile } from "./support/entryArguments.ts";
import { alchemyStandIn, OK, website, type Answer } from "./support/standIns.ts";

const ENTRIES = {
  deploy: fileURLToPath(new URL("../src/main.ts", import.meta.url)),
  destroy: fileURLToPath(new URL("../src/destroy.ts", import.meta.url)),
};

/**
 * A module that fails at load like `oxc-parser` without the native binding of the platform. It
 * declares the export, so the failure comes from the evaluation and not from the link.
 */
const BROKEN_PARSER = `data:text/javascript,${encodeURIComponent(
  'export let parseSync; throw new Error("Cannot find native binding. npm has a bug related to optional dependencies.");',
)}`;

/**
 * The Node arguments that resolve `oxc-parser` to `BROKEN_PARSER` (public issue #15). The hook
 * replaces only that specifier, so every other module loads as in a deploy. `encodeURIComponent`
 * encodes each double quote, so `BROKEN_PARSER` is safe in a double-quoted string.
 */
const MISSING_PARSER = [
  "--import",
  `data:text/javascript,${encodeURIComponent(
    `import { registerHooks } from "node:module";
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "oxc-parser"
      ? { url: "${BROKEN_PARSER}", shortCircuit: true }
      : next(specifier, context),
});`,
  )}`,
];

interface EntryResult {
  readonly exitCode: number;
  readonly stderr: string;
  /** The arguments of each call of the stand-in `alchemy`, or null when Alchemy did not start. */
  readonly alchemyArgs: string | null;
}

/** Runs an entry without the keys of Fallow Cloud, with the stand-in first on the PATH. */
const runEntry = (
  entry: keyof typeof ENTRIES,
  stage: string | null,
  environment: string,
  extraArgs: ReadonlyArray<string> = [],
  variables: Readonly<Record<string, string>> = {},
  nodeArgs: ReadonlyArray<string> = [],
  outputPath?: string,
): Effect.Effect<EntryResult, unknown, NodeServices.NodeServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const site = yield* website([OK]);
      const { bin, calls: marker } = yield* alchemyStandIn(site.url, {}, outputPath);
      const searchPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [...nodeArgs, ENTRIES[entry]], {
          env: {
            ...variables,
            ...(yield* argumentsFile([
              ...extraArgs,
              ...(stage === null ? [] : ["--stage", stage]),
            ])),
            PATH: `${bin}:${searchPath}`,
            ISAGENTREADY_ENV: environment,
          },
        }),
      );
      const [stderr, exitCode] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(handle.stderr)), handle.exitCode],
        { concurrency: 2 },
      );
      const alchemyArgs = (yield* fs.exists(marker))
        ? Str.trim(yield* fs.readFileString(marker))
        : null;
      return { exitCode, stderr, alchemyArgs };
    }),
  );

describe.each(["deploy", "destroy"] as const)("stack-%s", (entry) => {
  it.effect("refuses prd without ISAGENTREADY_ENV=production", () =>
    Effect.gen(function* () {
      const result = yield* runEntry(entry, "prd", "preview");
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("ISAGENTREADY_ENV=production");
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses ISAGENTREADY_ENV=production on another stage", () =>
    Effect.gen(function* () {
      const result = yield* runEntry(entry, "shadow", "production");
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("--stage prd");
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each([{}, { ALCHEMY_STAGE: "" }, { ALCHEMY_STAGE: "pr-12" }])(
    "refuses a command without --stage before Alchemy starts (ALCHEMY_STAGE %o)",
    (variables) =>
      Effect.gen(function* () {
        const result = yield* runEntry(entry, null, "preview", ["--yes"], variables);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("needs --stage <name>");
        expect(result.alchemyArgs).toBeNull();
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a repeated --stage before Alchemy starts", () =>
    Effect.gen(function* () {
      const result = yield* runEntry(entry, "pr-12", "preview", ["--stage=pr-13"]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('"--stage" more than once');
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("starts Alchemy for a matching stage", () =>
    Effect.gen(function* () {
      const result = yield* runEntry(entry, "pr-12", "preview");
      expect(result.exitCode).toBe(0);
      expect(result.alchemyArgs).toBe(
        entry === "deploy"
          ? "deploy --stage pr-12\nstate read isagentready/pr-12/output"
          : "destroy --stage pr-12",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

/** Runs `git` in `cwd` without the signing setup of the machine. */
const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.exitCode(
      ChildProcess.make(
        "git",
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.com",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { cwd },
      ),
    ),
  );

/** Writes an alternate Alchemy config file in a temporary folder and returns its path. */
const writeAlternateConfig = (name: string, source: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-config-" });
    const file = `${directory}/${name}`;
    yield* fs.writeFileString(file, source);
    return file;
  });

const DEMO_STACK_CONFIG =
  'import * as Alchemy from "alchemy";\n' +
  'import * as Effect from "effect/Effect";\n' +
  'import * as Layer from "effect/Layer";\n' +
  'export default Alchemy.Stack("demo", { providers: Layer.empty, state: Alchemy.localState() }, Effect.succeed({}));\n';

describe("stack-deploy with an alternate Alchemy config", () => {
  it.effect("reads the stack outputs of the stack declared by the alternate config", () =>
    Effect.gen(function* () {
      const config = yield* writeAlternateConfig("alternate.mjs", DEMO_STACK_CONFIG);
      const result = yield* runEntry(
        "deploy",
        "review",
        "preview",
        ["--config", config],
        {},
        [],
        "demo/review/output",
      );
      expect(result.exitCode).toBe(0);
      expect(result.alchemyArgs).toBe(
        `deploy --config ${config} --stage review\nstate read demo/review/output --config=${config}`,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "refuses an alternate config whose stack name cannot be read before Alchemy starts",
    () =>
      Effect.gen(function* () {
        const config = yield* writeAlternateConfig(
          "dynamic.mjs",
          'import { makeStack } from "./helper.mjs";\nexport default makeStack("demo");\n',
        );
        const result = yield* runEntry("deploy", "review", "preview", ["--config", config]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("stack name");
        expect(result.alchemyArgs).toBeNull();
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses an alternate config that does not exist without echoing query strings", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-config-" });
      const missing = `${directory}/missing.mjs?ref=EXAMPLE_SECRET`;
      const result = yield* runEntry("deploy", "review", "preview", ["--config", missing]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("cannot read the Alchemy config");
      expect(result.stderr).not.toContain("EXAMPLE_SECRET");
      expect(result.stderr).not.toContain("ref=");
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect.each(["--dry-run", "--help"])(
    "allows %s with a dynamic alternate config and without oxc-parser",
    (modeFlag) =>
      Effect.gen(function* () {
        const config = yield* writeAlternateConfig(
          "dynamic.mjs",
          'import { makeStack } from "./helper.mjs";\nexport default makeStack("demo");\n',
        );
        const result = yield* runEntry(
          "deploy",
          "review",
          "preview",
          ["--config", config, modeFlag],
          {},
          MISSING_PARSER,
        );
        expect(result.exitCode).toBe(0);
        expect(result.alchemyArgs).toBe(`deploy --config ${config} ${modeFlag} --stage review`);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses an alternate config when oxc-parser does not load before Alchemy starts", () =>
    Effect.gen(function* () {
      const config = yield* writeAlternateConfig("alternate.mjs", DEMO_STACK_CONFIG);
      const result = yield* runEntry(
        "deploy",
        "review",
        "preview",
        ["--config", config],
        {},
        MISSING_PARSER,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("oxc-parser does not load");
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("stack-deploy with the -- separator", () => {
  it.effect("passes the config after -- to Alchemy and reads the stack outputs of it", () =>
    Effect.gen(function* () {
      const config = yield* writeAlternateConfig("alternate.ts", DEMO_STACK_CONFIG);
      const result = yield* runEntry(
        "deploy",
        null,
        "preview",
        ["--stage", "review", "--", config],
        {},
        [],
        "demo/review/output",
      );
      expect(result.exitCode).toBe(0);
      expect(result.alchemyArgs).toBe(
        `deploy --stage review -- ${config}\nstate read demo/review/output --config=${config}`,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses two configs with -- before Alchemy starts", () =>
    Effect.gen(function* () {
      const result = yield* runEntry("deploy", null, "preview", [
        "a.ts",
        "--stage",
        "review",
        "--",
        "b.ts",
      ]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain('"--config" more than once');
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("stack-deploy with arguments that it cannot read with certainty", () => {
  it.effect.each([
    ["--log-format", "json", "alternate.ts"],
    ["-yc=alternate.ts"],
    ["--yes", "true", "alternate.ts"],
  ])("refuses %s before Alchemy starts", (args) =>
    Effect.gen(function* () {
      const result = yield* runEntry("deploy", "pr-12", "preview", args);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("stack-deploy does not accept");
      expect(result.alchemyArgs).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

/** Writes a stack module that imports one runner module and one Worker module. */
const writeRunnerRepository = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${root}/apps/scan-runner/src`, { recursive: true });
    yield* fs.makeDirectory(`${root}/apps/api/src`, { recursive: true });
    yield* fs.makeDirectory(`${root}/apps/web/src`, { recursive: true });
    yield* fs.writeFileString(
      `${root}/alchemy.run.ts`,
      'import "./apps/scan-runner/src/runtime.ts";\nimport "./apps/api/src/worker.ts";\nimport "./apps/web/src/Website.ts";\n',
    );
    yield* fs.writeFileString(`${root}/apps/scan-runner/src/runtime.ts`, "export const a = 1;\n");
    yield* fs.writeFileString(`${root}/apps/api/src/worker.ts`, "export const b = 1;\n");
    yield* fs.writeFileString(`${root}/apps/web/src/Website.ts`, "export const c = 1;\n");
  });

interface CoverageDeployResult extends EntryResult {
  /** The commit SHA of the temporary repository. */
  readonly sha: string;
  /** Each argument of each call of the stand-in `fallow`, one per line. */
  readonly fallowArgs: ReadonlyArray<string>;
  /** The paths of the requests to the stand-in Fallow Cloud. */
  readonly fallowCloudPaths: ReadonlyArray<string>;
  /** The paths of the requests to the stand-in Website Worker. */
  readonly websitePaths: ReadonlyArray<string>;
}

/**
 * Runs the deploy entry with both Fallow Cloud keys in a new repository with one commit. The
 * stand-ins exit with `exitCodes`. When `exitCodes.fallow` is `"missing"`, the stand-in folder
 * holds only `alchemy` and a link to `git`, and is the whole `PATH`, so no real `fallow` on the
 * machine is visible. The stand-in Fallow Cloud gives `registration` to `POST /v1/deployments`.
 * `nodeArgs` go to Node before the entry, `deployArgs` go to the entry, and `environment` is the
 * value of `ISAGENTREADY_ENV`.
 */
const runCoverageDeploy = (
  exitCodes: { readonly deploy?: number; readonly fallow?: number | "missing" },
  registration: Answer,
  nodeArgs: ReadonlyArray<string> = [],
  deployArgs: ReadonlyArray<string> = ["--stage", "pr-12"],
  environment = "preview",
): Effect.Effect<CoverageDeployResult, unknown, NodeServices.NodeServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const site = yield* website([OK]);
      const fallowCloud = yield* website([registration]);
      const standInExitCodes = {
        ...(exitCodes.deploy === undefined ? {} : { deploy: exitCodes.deploy }),
        ...(typeof exitCodes.fallow === "number" ? { fallow: exitCodes.fallow } : {}),
      };
      const { bin, calls, fallowCalls } = yield* alchemyStandIn(site.url, standInExitCodes);
      const repository = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-repository-" });
      yield* writeRunnerRepository(repository);
      yield* git(repository, ["init", "-q"]);
      yield* git(repository, ["add", "."]);
      yield* git(repository, ["commit", "-q", "-m", "start"]);
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const sha = Str.trim(
        yield* spawner.string(ChildProcess.make("git", ["rev-parse", "HEAD"], { cwd: repository })),
      );
      let entryPath: string;
      if (exitCodes.fallow === "missing") {
        const gitPath = Str.trim(
          yield* spawner.string(ChildProcess.make("/bin/sh", ["-c", "command -v git"])),
        );
        yield* fs.remove(`${bin}/fallow`);
        yield* fs.symlink(gitPath, `${bin}/git`);
        entryPath = bin;
      } else {
        const searchPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
        entryPath = `${bin}:${searchPath}`;
      }
      const handle = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [...nodeArgs, ENTRIES.deploy], {
          cwd: repository,
          env: {
            ...(yield* argumentsFile(deployArgs)),
            PATH: entryPath,
            ISAGENTREADY_ENV: environment,
            FALLOW_API_KEY: "fallow_live_k1_entries-test-value",
            FALLOW_INGEST_KEY: "fallow_pub_k1_entries-test-value",
            FALLOW_API_URL: fallowCloud.url,
          },
        }),
      );
      const [stderr, exitCode] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(handle.stderr)), handle.exitCode],
        { concurrency: 2 },
      );
      return {
        sha,
        exitCode,
        stderr,
        alchemyArgs: (yield* fs.exists(calls)) ? Str.trim(yield* fs.readFileString(calls)) : null,
        fallowArgs: (yield* fs.exists(fallowCalls))
          ? Str.split("\n")(Str.trim(yield* fs.readFileString(fallowCalls)))
          : [],
        fallowCloudPaths: [...fallowCloud.paths],
        websitePaths: [...site.paths],
      };
    }),
  );

const REGISTERED: Answer = { status: 201, body: "{}" };
const UNAVAILABLE: Answer = { status: 503, body: "{}" };
const DEPLOYED = "deploy --stage pr-12\nstate read isagentready/pr-12/output";
const INVENTORY_FAILED = "The inventory upload of ";
const NOT_REGISTERED = "Fallow Cloud did not register the deployment";
/** The exit code of a deploy that passed its check, while a Fallow Cloud step failed. */
const DEPLOYED_WITH_COVERAGE_FAILURE = 75;
// The summary does not claim that the whole stage runs the commit: `--include` and `--exclude`
// deploy only the selected resources.
const COVERAGE_SUMMARY = "The requested deploy and the check passed for ";

/** The number of times that `text` holds `part`. */
const occurrences = (text: string, part: string): number => Str.split(part)(text).length - 1;

describe("stack-deploy with the Fallow Cloud keys", () => {
  it.live(
    "checks the API Worker also when Fallow Cloud refuses the registration, and exits 75",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({}, UNAVAILABLE);
        expect(result.exitCode).toBe(DEPLOYED_WITH_COVERAGE_FAILURE);
        expect(occurrences(result.stderr, COVERAGE_SUMMARY)).toBe(1);
        expect(occurrences(result.stderr, NOT_REGISTERED)).toBe(1);
        expect(result.fallowCloudPaths).toEqual(["/v1/deployments"]);
        expect(result.alchemyArgs).toBe(DEPLOYED);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
        // The inventory holds the runner and API Worker modules and excludes the Website Worker,
        // followed by the static dead-code findings upload for the same SHA.
        expect(result.fallowArgs).toEqual([
          "coverage",
          "upload-inventory",
          "--with-callers",
          "--project-id=isagentready/isagentready",
          `--git-sha=${result.sha}`,
          "--exclude-paths=alchemy.run.ts",
          "--exclude-paths=apps/web/**",
          "coverage",
          "upload-static-findings",
          "--project-id=isagentready/isagentready",
          `--git-sha=${result.sha}`,
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "deploys, registers and checks the API Worker when the inventory upload fails, and exits 75",
    () =>
      Effect.gen(function* () {
        // Exit code 7 is the network error of `fallow coverage upload-inventory`.
        const result = yield* runCoverageDeploy({ fallow: 7 }, REGISTERED);
        expect(result.exitCode).toBe(DEPLOYED_WITH_COVERAGE_FAILURE);
        expect(occurrences(result.stderr, INVENTORY_FAILED)).toBe(1);
        expect(occurrences(result.stderr, "exit code 7 (network error;")).toBe(2);
        expect(occurrences(result.stderr, "did not take")).toBe(0);
        expect(occurrences(result.stderr, NOT_REGISTERED)).toBe(0);
        expect(occurrences(result.stderr, COVERAGE_SUMMARY)).toBe(1);
        expect(occurrences(result.stderr, "The stage runs")).toBe(0);
        expect(result.alchemyArgs).toBe(DEPLOYED);
        expect(result.fallowCloudPaths).toEqual(["/v1/deployments"]);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "prints only the fixed text of inventoryFailure when fallow does not start, and deploys",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({ fallow: "missing" }, REGISTERED);
        expect(result.exitCode).toBe(DEPLOYED_WITH_COVERAGE_FAILURE);
        expect(Str.split("\n")(Str.trim(result.stderr))).toEqual([
          `The inventory upload of ${result.sha} did not complete: ChildProcess.spawn failed (NotFound). The entry does not print the details, because they can hold an argument. The deploy continues. Upload the inventory again with a new deploy.`,
          `The static findings upload of ${result.sha} did not complete: ChildProcess.spawn failed (NotFound). The entry does not print the details, because they can hold an argument. The deploy continues. Upload the static findings again with a new deploy.`,
          `The requested deploy and the check passed for ${result.sha}. A Fallow Cloud step failed, so the script ends with exit code ${DEPLOYED_WITH_COVERAGE_FAILURE}.`,
        ]);
        expect(result.stderr).not.toContain("--project-id=");
        expect(result.stderr).not.toContain("isagentready/isagentready");
        expect(result.stderr).not.toContain("--exclude-paths=");
        expect(result.fallowArgs).toEqual([]);
        expect(result.alchemyArgs).toBe(DEPLOYED);
        expect(result.fallowCloudPaths).toEqual(["/v1/deployments"]);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "reports each failed Fallow Cloud step once when the upload and the registration fail",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({ fallow: 1 }, UNAVAILABLE);
        expect(result.exitCode).toBe(DEPLOYED_WITH_COVERAGE_FAILURE);
        expect(occurrences(result.stderr, COVERAGE_SUMMARY)).toBe(1);
        expect(occurrences(result.stderr, INVENTORY_FAILED)).toBe(1);
        expect(occurrences(result.stderr, NOT_REGISTERED)).toBe(1);
        expect(result.alchemyArgs).toBe(DEPLOYED);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "reports the inventory failure also when the deploy fails, and skips the later steps",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({ deploy: 42, fallow: 1 }, REGISTERED);
        expect(result.exitCode).toBe(1);
        expect(occurrences(result.stderr, INVENTORY_FAILED)).toBe(1);
        expect(occurrences(result.stderr, "alchemy deploy ended with exit code 42.")).toBe(1);
        expect(occurrences(result.stderr, COVERAGE_SUMMARY)).toBe(0);
        expect(result.alchemyArgs).toBe("deploy --stage pr-12");
        expect(result.fallowCloudPaths).toEqual([]);
        expect(result.websitePaths).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "deploys, registers and checks the API Worker when oxc-parser does not load, and exits 75",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({}, REGISTERED, MISSING_PARSER);
        expect(result.exitCode).toBe(DEPLOYED_WITH_COVERAGE_FAILURE);
        expect(occurrences(result.stderr, INVENTORY_FAILED)).toBe(1);
        expect(occurrences(result.stderr, "oxc-parser does not load")).toBe(1);
        expect(occurrences(result.stderr, "Cannot find native binding")).toBe(1);
        expect(occurrences(result.stderr, COVERAGE_SUMMARY)).toBe(1);
        expect(result.fallowArgs).toEqual([
          "coverage",
          "upload-static-findings",
          "--project-id=isagentready/isagentready",
          `--git-sha=${result.sha}`,
        ]);
        expect(result.alchemyArgs).toBe(DEPLOYED);
        expect(result.fallowCloudPaths).toEqual(["/v1/deployments"]);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "refuses an invalid stage name and a repeated boolean flag before inventory upload and Alchemy",
    () =>
      Effect.gen(function* () {
        for (const args of [
          ["--stage", "review.v2"],
          ["--stage", "review", "--yes", "-y"],
        ]) {
          const result = yield* runCoverageDeploy({}, REGISTERED, [], args, "preview");
          expect(result.exitCode).toBe(1);
          expect(result.stderr).toContain("stack-deploy does not accept");
          expect(result.fallowArgs).toEqual([]);
          expect(result.alchemyArgs).toBeNull();
          expect(result.fallowCloudPaths).toEqual([]);
          expect(result.websitePaths).toEqual([]);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );
});

describe("stack-deploy without the Fallow Cloud keys", () => {
  it.effect("deploys and checks the API Worker when oxc-parser does not load", () =>
    Effect.gen(function* () {
      const result = yield* runEntry("deploy", "pr-12", "preview", [], {}, MISSING_PARSER);
      expect(result.exitCode).toBe(0);
      expect(result.alchemyArgs).toBe(DEPLOYED);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("the hourly production deploy: stack-deploy --stage prd --yes", () => {
  const HOURLY = ["--stage", "prd", "--yes"];

  it.effect("deploys and checks prd without the Fallow Cloud keys, and exits 0", () =>
    Effect.gen(function* () {
      const result = yield* runEntry("deploy", null, "production", HOURLY);
      expect(result.exitCode).toBe(0);
      expect(result.alchemyArgs).toBe(
        "deploy --stage prd --yes\nstate read isagentready/prd/output",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live(
    "exits 0 with the keys when each step passes",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({}, REGISTERED, [], HOURLY, "production");
        expect(result.exitCode).toBe(0);
        expect(result.alchemyArgs).toBe(
          "deploy --stage prd --yes\nstate read isagentready/prd/output",
        );
        expect(result.fallowCloudPaths).toEqual(["/v1/deployments"]);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "exits 75 with the keys when only a Fallow Cloud step fails",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({}, UNAVAILABLE, [], HOURLY, "production");
        expect(result.exitCode).toBe(DEPLOYED_WITH_COVERAGE_FAILURE);
        expect(result.alchemyArgs).toBe(
          "deploy --stage prd --yes\nstate read isagentready/prd/output",
        );
        expect(result.websitePaths).toEqual(["/health/detailed"]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "exits 1 with the keys when alchemy deploy fails",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy(
          { deploy: 42 },
          REGISTERED,
          [],
          HOURLY,
          "production",
        );
        expect(result.exitCode).toBe(1);
        expect(result.alchemyArgs).toBe("deploy --stage prd --yes");
        expect(result.websitePaths).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );
});
