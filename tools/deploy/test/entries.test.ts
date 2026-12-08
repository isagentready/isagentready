/**
 * The entries of `pnpm stack:deploy` and `pnpm stack:destroy` refuse a stage that does not match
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
import { alchemyStandIn, OK, website, type Answer } from "./support/standIns.ts";

const ENTRIES = {
  deploy: fileURLToPath(new URL("../src/main.ts", import.meta.url)),
  destroy: fileURLToPath(new URL("../src/destroy.ts", import.meta.url)),
};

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
): Effect.Effect<EntryResult, unknown, NodeServices.NodeServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const site = yield* website([OK]);
      const { bin, calls: marker } = yield* alchemyStandIn(site.url);
      const searchPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          process.execPath,
          [ENTRIES[entry], ...extraArgs, ...(stage === null ? [] : ["--stage", stage])],
          { env: { ...variables, PATH: `${bin}:${searchPath}`, ISAGENTREADY_ENV: environment } },
        ),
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

describe.each(["deploy", "destroy"] as const)("pnpm stack:%s", (entry) => {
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

describe("pnpm stack:deploy with an alternate Alchemy config", () => {
  it.effect("reads the stack outputs of the same config", () =>
    Effect.gen(function* () {
      const result = yield* runEntry("deploy", "pr-12", "preview", ["--config", "alternate.ts"]);
      expect(result.exitCode).toBe(0);
      expect(result.alchemyArgs).toBe(
        "deploy --config alternate.ts --stage pr-12\nstate read isagentready/pr-12/output --config=alternate.ts",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("pnpm stack:deploy with arguments that it cannot read with certainty", () => {
  it.effect.each([
    ["--log-format", "json", "alternate.ts"],
    ["-yc=alternate.ts"],
    ["--yes", "true", "alternate.ts"],
  ])("refuses %s before Alchemy starts", (args) =>
    Effect.gen(function* () {
      const result = yield* runEntry("deploy", "pr-12", "preview", args);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("pnpm stack:deploy does not accept");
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
  /** Each argument of each call of the stand-in `fallow`, one per line. */
  readonly fallowArgs: ReadonlyArray<string>;
  /** The paths of the requests to the stand-in Fallow Cloud. */
  readonly fallowCloudPaths: ReadonlyArray<string>;
  /** The paths of the requests to the stand-in Website Worker. */
  readonly websitePaths: ReadonlyArray<string>;
}

/**
 * Runs the deploy entry with both Fallow Cloud keys in a new repository with one commit. The
 * stand-ins exit with `exitCodes`. The stand-in Fallow Cloud gives `registration` to
 * `POST /v1/deployments`.
 */
const runCoverageDeploy = (
  exitCodes: { readonly deploy?: number; readonly fallow?: number },
  registration: Answer,
): Effect.Effect<CoverageDeployResult, unknown, NodeServices.NodeServices> =>
  Effect.scoped(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const site = yield* website([OK]);
      const fallowCloud = yield* website([registration]);
      const { bin, calls, fallowCalls } = yield* alchemyStandIn(site.url, exitCodes);
      const repository = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-repository-" });
      yield* writeRunnerRepository(repository);
      yield* git(repository, ["init", "-q"]);
      yield* git(repository, ["add", "."]);
      yield* git(repository, ["commit", "-q", "-m", "start"]);
      const searchPath = yield* Config.String("PATH").pipe(Config.withDefault(""));
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [ENTRIES.deploy, "--stage", "pr-12"], {
          cwd: repository,
          env: {
            PATH: `${bin}:${searchPath}`,
            ISAGENTREADY_ENV: "preview",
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
        exitCode,
        stderr,
        alchemyArgs: (yield* fs.exists(calls)) ? Str.trim(yield* fs.readFileString(calls)) : null,
        fallowArgs: Str.split("\n")(Str.trim(yield* fs.readFileString(fallowCalls))),
        fallowCloudPaths: [...fallowCloud.paths],
        websitePaths: [...site.paths],
      };
    }),
  );

const REGISTERED: Answer = { status: 201, body: "{}" };
const UNAVAILABLE: Answer = { status: 503, body: "{}" };
const DEPLOYED = "deploy --stage pr-12\nstate read isagentready/pr-12/output";
const INVENTORY_FAILED = "Fallow Cloud did not take the inventory";
const NOT_REGISTERED = "Fallow Cloud did not register the deployment";

/** The number of times that `text` holds `part`. */
const occurrences = (text: string, part: string): number => Str.split(part)(text).length - 1;

describe("pnpm stack:deploy with the Fallow Cloud keys", () => {
  it.live(
    "checks the API Worker also when Fallow Cloud refuses the registration, and exits 1",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({}, UNAVAILABLE);
        expect(result.exitCode).toBe(1);
        expect(occurrences(result.stderr, NOT_REGISTERED)).toBe(1);
        expect(result.fallowCloudPaths).toEqual(["/v1/deployments"]);
        expect(result.alchemyArgs).toBe(DEPLOYED);
        expect(result.websitePaths).toEqual(["/health/detailed"]);
        // The inventory holds the runner and API Worker modules and excludes the Website Worker.
        expect(result.fallowArgs.slice(0, 4)).toEqual([
          "coverage",
          "upload-inventory",
          "--with-callers",
          "--project-id=BartWaardenburg/isagentready.com",
        ]);
        expect(result.fallowArgs.slice(5)).toEqual([
          "--exclude-paths=alchemy.run.ts",
          "--exclude-paths=apps/web/**",
        ]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );

  it.live(
    "deploys, registers and checks the API Worker when the inventory upload fails, and exits 1",
    () =>
      Effect.gen(function* () {
        const result = yield* runCoverageDeploy({ fallow: 1 }, REGISTERED);
        expect(result.exitCode).toBe(1);
        expect(occurrences(result.stderr, INVENTORY_FAILED)).toBe(1);
        expect(occurrences(result.stderr, NOT_REGISTERED)).toBe(0);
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
        expect(result.exitCode).toBe(1);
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
        expect(result.alchemyArgs).toBe("deploy --stage pr-12");
        expect(result.fallowCloudPaths).toEqual([]);
        expect(result.websitePaths).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
    30_000,
  );
});
