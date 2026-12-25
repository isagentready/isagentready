import * as Cloudflare from "@alchemy.run/cloudflare";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import Stack from "../../../alchemy.run.ts";
import { startFakeMonitoring } from "../support/fakeMonitoring.ts";
import { startGate } from "../support/gate.ts";
import { postScan, waitForResult } from "../support/scanClient.ts";
import { SCANNED_DOMAINS } from "./spec/routes.ts";

/**
 * Bombadil explores the website of a local stack and checks the properties of
 * `spec/specification.ts` in each state. See `docs/development/ui-properties.md`.
 *
 * Before the run, the lane scans the fixture sites of `SCANNED_DOMAINS`, so the
 * report and compare pages have data. The rankings come from the seed of
 * `../support/rankingsSeed.ts`. The fake monitoring provider of the stack lane answers the
 * monitoring flows. The lane starts no fake Stripe: its checkout URL is the real hosted
 * checkout, so a checkout would leave the site. The checkout form shows its failure notice.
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

/**
 * `true` runs Chromium without its sandbox. The hosted Linux runner of CI needs it: it has no
 * user namespaces for the sandbox.
 */
const noSandbox = Config.Boolean("BOMBADIL_NO_SANDBOX").pipe(Config.withDefault(false));

/**
 * The Chromium build of Bombadil: `headless-shell` or `full`. In runs of minutes on macOS, the
 * full Chromium crashed four times (signal 5) on a click of the theme toggle, and the headless
 * shell had no crash. On the Linux runner of CI, the headless shell stopped three times with
 * "previous begin frame still pending", so CI uses the full Chromium.
 * See docs/development/ui-properties.md.
 */
const chromeVariant = Config.Literals(["headless-shell", "full"], "BOMBADIL_CHROME_VARIANT").pipe(
  Config.withDefault("headless-shell"),
);

type ChromeVariant = "headless-shell" | "full";

/** The folder of the trace. CI keeps it as an artifact when a property fails. */
const outputDir = Config.String("BOMBADIL_OUTPUT_DIR").pipe(Config.withDefault(`${root}.bombadil`));

const gateScope = Scope.makeUnsafe();

const context = beforeAll(
  Effect.gen(function* () {
    // The scan runner container asks the open gate before it serves.
    yield* startGate.pipe(Scope.provide(gateScope));
    yield* startFakeMonitoring.pipe(Scope.provide(gateScope));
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
afterAll(Effect.ensuring(destroy(Stack), Scope.close(gateScope, Exit.void)), { timeout: 300_000 });

/** The viewports of the lane. Each viewport has its own Bombadil run of the full time limit. */
const VIEWPORTS = [
  { name: "phone", width: 375, height: 812 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

type Viewport = (typeof VIEWPORTS)[number];

/** Optional viewport filter so CI can run phone and desktop explorations in parallel jobs. */
const activeViewports: ReadonlyArray<Viewport> = Option.match(
  Effect.runSync(
    Config.option(Config.Literals(["phone", "desktop"], "BOMBADIL_VIEWPORT")).pipe(Effect.orDie),
  ),
  {
    onNone: () => VIEWPORTS,
    onSome: (name) => Arr.filter(VIEWPORTS, (viewport) => viewport.name === name),
  },
);

/**
 * The options of each Bombadil command for a viewport. A reproduce or shrink run needs the same
 * options as the test run.
 */
const sharedOptions = (
  websiteUrl: string,
  viewport: Viewport,
  variant: ChromeVariant,
  sandbox: boolean,
): ReadonlyArray<string> => [
  "--headless",
  "--chrome-variant",
  variant,
  ...(sandbox ? [] : ["--no-sandbox"]),
  "--width",
  String(viewport.width),
  "--height",
  String(viewport.height),
  `${websiteUrl}/en`,
  specification,
];

/**
 * The path of the Chromium of the pinned Playwright, on macOS and on Linux. Playwright has no
 * public API for the path of the headless shell, but its default headless browser is the shell.
 */
const chromePath = (variant: ChromeVariant): Effect.Effect<string> =>
  variant === "full"
    ? Effect.sync(() => chromium.executablePath())
    : Effect.acquireUseRelease(
        Effect.promise(() => chromium.launchServer()),
        (server) => Effect.sync(() => server.process().spawnfile),
        (server) => Effect.promise(() => server.close()),
      );

/** Runs Bombadil with the output on the console of the lane, and gives its exit code. */
const runBombadil = (
  args: ReadonlyArray<string>,
  variant: ChromeVariant,
): Effect.Effect<number, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    return yield* spawner.exitCode(
      ChildProcess.make("node", [bombadil, ...args], {
        cwd: root,
        env: { CHROME: yield* chromePath(variant) },
        extendEnv: true,
        stdout: "inherit",
        stderr: "inherit",
      }),
    );
  }).pipe(Effect.orDie);

/** The first property that a trace violates, from `bombadil trace --json`. */
const firstViolation = (
  trace: string,
): Effect.Effect<string | null, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make("node", [bombadil, "trace", "--json", trace], { cwd: root }),
    );
    const output = yield* Stream.mkString(Stream.decodeText(handle.stdout));
    return /"violations":\[\{"name":"([^"]+)"/.exec(output)?.[1] ?? null;
  }).pipe(Effect.scoped, Effect.orDie);

for (const viewport of activeViewports) {
  test(
    `random exploration of the website keeps each UI property (${viewport.name})`,
    Effect.gen(function* () {
      const { websiteUrl } = yield* context;
      const limit = yield* Effect.orDie(timeLimit);
      const dir = yield* Effect.orDie(outputDir);
      yield* Effect.orDie((yield* FileSystem.FileSystem).makeDirectory(dir, { recursive: true }));
      const trace = `${dir}/${viewport.name}.bin`;
      const variant = yield* Effect.orDie(chromeVariant);
      const options = sharedOptions(
        websiteUrl,
        viewport,
        variant,
        !(yield* Effect.orDie(noSandbox)),
      );
      const code = yield* runBombadil(
        [
          "browser",
          "test",
          "--exit-on-violation",
          "--time-limit",
          limit,
          "--output-path",
          trace,
          "--output-path-overwrite",
          ...options,
        ],
        variant,
      );
      // Exit code 2 is a property violation. The stack still runs, so Bombadil shrinks the
      // trace to a shorter list of steps with the same violation. A trace can violate more than
      // one property in a state; the shrink then needs one of them.
      const shrunk = `${dir}/${viewport.name}-shrunk.bin`;
      const property = code === 2 ? yield* firstViolation(trace) : null;
      const shrinkCode =
        property === null
          ? null
          : yield* runBombadil(
              [
                "browser",
                "shrink",
                "--trace",
                trace,
                "--property",
                property,
                "--time-limit",
                yield* Effect.orDie(shrinkTimeLimit),
                "--output-path",
                shrunk,
                "--output-path-overwrite",
                ...options,
              ],
              variant,
            );
      const shrinkReport =
        shrinkCode === null
          ? []
          : shrinkCode === 0
            ? [`Shrunk trace for ${property ?? ""}: ${shrunk}`]
            : [`Shrinking for ${property ?? ""} stopped with exit code ${shrinkCode}.`];
      const report = Arr.join(
        [
          `Bombadil stopped with exit code ${code}. Trace: ${trace}`,
          ...shrinkReport,
          "Inspect a trace: pnpm exec bombadil browser inspect <trace>",
        ],
        "\n",
      );
      expect(code, report).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
}
