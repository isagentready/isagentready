import * as Cloudflare from "@alchemy.run/cloudflare";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Scope from "effect/Scope";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import Stack from "../../../alchemy.run.ts";
import { startGate } from "../support/gate.ts";
import { postScan, waitForResult } from "../support/scanClient.ts";
import { SCANNED_DOMAINS } from "./spec/routes.ts";

/**
 * Bombadil explores the website of a local stack and checks the properties of
 * `spec/specification.ts` in each state. See `docs/development/ui-properties.md`.
 *
 * Before the run, the lane scans the fixture sites of `SCANNED_DOMAINS`, so the
 * report and compare pages have data. The rankings come from the seed of
 * `../support/rankingsSeed.ts`.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const root = fileURLToPath(new URL("../../..", import.meta.url));
const specification = fileURLToPath(new URL("./spec/specification.ts", import.meta.url));
const bombadil = `${root}/node_modules/@antithesishq/bombadil/bin/bombadil.js`;

/** The time that Bombadil explores each viewport, with a unit suffix (`s`, `m` or `h`). */
const timeLimit = Config.String("BOMBADIL_TIME_LIMIT").pipe(Config.withDefault("2m"));

/** The time that Bombadil shrinks a trace with a violation. */
const shrinkTimeLimit = Config.String("BOMBADIL_SHRINK_TIME_LIMIT").pipe(Config.withDefault("5m"));

/** The folder of the trace. CI keeps it as an artifact when a property fails. */
const outputDir = Config.String("BOMBADIL_OUTPUT_DIR").pipe(Config.withDefault(`${root}.bombadil`));

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    // The scan runner container asks the open gate before it serves.
    yield* startGate.pipe(Scope.provide(gateScope));
    const { apiUrl, websiteUrl } = yield* deploy(Stack);
    yield* Test.getWhenReady(`${apiUrl}/health`);
    yield* Test.getWhenReady(`${websiteUrl}/health`);
    for (const domain of SCANNED_DOMAINS) {
      yield* postScan(apiUrl, domain);
      expect((yield* waitForResult(apiUrl, domain)).status).toBe(200);
    }
    return { websiteUrl };
  }),
  { timeout: 900_000 },
);
afterAll(Effect.andThen(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

/** The viewports of the lane. Each viewport has its own Bombadil run of the full time limit. */
const VIEWPORTS = [
  { name: "phone", width: 375, height: 812 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

type Viewport = (typeof VIEWPORTS)[number];

/**
 * The options of each Bombadil command for a viewport. A reproduce or shrink run needs the same
 * options as the test run.
 */
const sharedOptions = (websiteUrl: string, viewport: Viewport): ReadonlyArray<string> => [
  // In runs of minutes with the full Chromium, the renderer crashed four times (signal 5) on a
  // click of the theme toggle. 15 000 theme clicks alone and Playwright did not repeat it. The
  // headless shell had no crash in the same runs. See docs/development/ui-properties.md.
  "--chrome-variant",
  "headless-shell",
  // A hosted Linux runner has no user namespaces for the sandbox of Chromium.
  ...(process.platform === "linux" ? ["--no-sandbox"] : []),
  "--width",
  String(viewport.width),
  "--height",
  String(viewport.height),
  `${websiteUrl}/en`,
  specification,
];

/**
 * The path of the Chromium headless shell of the pinned Playwright, on macOS and on Linux.
 * Playwright has no public API for the path, but its default headless browser is the shell.
 */
const headlessShell: Effect.Effect<string> = Effect.acquireUseRelease(
  Effect.promise(() => chromium.launchServer()),
  (server) => Effect.sync(() => server.process().spawnfile),
  (server) => Effect.promise(() => server.close()),
);

/** Runs Bombadil with the output on the console of the lane, and gives its exit code. */
const runBombadil = (
  args: ReadonlyArray<string>,
): Effect.Effect<number, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.exitCode(
      ChildProcess.make("node", [bombadil, ...args], {
        cwd: root,
        env: { CHROME: yield* headlessShell },
        extendEnv: true,
        stdout: "inherit",
        stderr: "inherit",
      }),
    );
  }).pipe(Effect.orDie);

for (const viewport of VIEWPORTS) {
  test(
    `random exploration of the website keeps each UI property (${viewport.name})`,
    Effect.gen(function* () {
      const { websiteUrl } = yield* context;
      const limit = yield* Effect.orDie(timeLimit);
      const dir = yield* Effect.orDie(outputDir);
      yield* Effect.orDie((yield* FileSystem.FileSystem).makeDirectory(dir, { recursive: true }));
      const trace = `${dir}/${viewport.name}.bin`;
      const options = sharedOptions(websiteUrl, viewport);
      const code = yield* runBombadil([
        "browser",
        "test",
        "--exit-on-violation",
        "--time-limit",
        limit,
        "--output-path",
        trace,
        "--output-path-overwrite",
        ...options,
      ]);
      // Exit code 2 is a property violation. The stack still runs, so Bombadil shrinks the
      // trace to a shorter list of steps with the same violation.
      const shrunk = `${dir}/${viewport.name}-shrunk.bin`;
      const shrinkCode =
        code === 2
          ? yield* runBombadil([
              "browser",
              "shrink",
              "--trace",
              trace,
              "--time-limit",
              yield* Effect.orDie(shrinkTimeLimit),
              "--output-path",
              shrunk,
              "--output-path-overwrite",
              ...options,
            ])
          : null;
      const report = Arr.join(
        [
          `Bombadil stopped with exit code ${code}. Trace: ${trace}`,
          ...(shrinkCode === null ? [] : [`Shrunk trace (exit code ${shrinkCode}): ${shrunk}`]),
          "Inspect a trace: pnpm exec bombadil browser inspect <trace>",
        ],
        "\n",
      );
      expect(code, report).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
}
