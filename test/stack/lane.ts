/**
 * Values that isolate one stack lane run from other worktrees and across
 * parallel test files. `vite.config.ts` computes them once before test
 * modules load and passes them through the environment.
 *
 * Alchemy isolates workerd ports and Docker image tags automatically.
 * Each parallel file gets its own stage name, working directory
 * (`STACK_LANE_CWD`) and host ports (`STACK_GATE_PORT`, `STACK_STRIPE_PORT`).
 * Stage names stay at 20 chars or fewer so Alchemy does not truncate Worker
 * names and break `support/docker.ts`.
 */
import * as Arr from "effect/Array";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Str from "effect/String";
import { createServer, type Server } from "node:net";
import type { TestSequencerConstructor } from "vite-plus/test/node";

/**
 * A 13-char test stage: `test_` and a short hash of `seed`.
 * Fits within Alchemy's 54-char Worker name limit (`isagentready-api-` +
 * stage + `-` + 16-char suffix = 47 chars) so `support/docker.ts` matches.
 */
const laneStage = (seed: string): string =>
  `test_${Str.padStart(8, "0")((Hash.string(seed) >>> 0).toString(16))}`;

/**
 * Reserves one free TCP port on all addresses for the current scope.
 * Sockets stay open until the scope closes, so every port allocated for one
 * run stays distinct across services and parallel files.
 */
const freePort: Effect.Effect<number, never, Scope.Scope> = Effect.map(
  Effect.acquireRelease(
    Effect.callback<{ readonly server: Server; readonly port: number }>((resume) => {
      const server = createServer();
      server.once("error", (error) => resume(Effect.die(error)));
      server.listen(0, "0.0.0.0", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        if (port > 0) {
          resume(Effect.succeed({ server, port }));
          return;
        }
        server.close(() => resume(Effect.die(new Error("no free port"))));
      });
    }),
    ({ server }) =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
      }),
  ),
  ({ port }) => port,
);

/**
 * The site audits of the lane: test credentials and short waits. No value
 * reaches Stripe. The Worker calls the fake Stripe API of the lane
 * (`support/fakeStripe.ts`), and the tests sign each webhook event.
 */
const siteAuditLaneEnv: Readonly<Record<string, string>> = {
  SITE_AUDITS_ENABLED: "true",
  SITE_AUDIT_STRIPE_SECRET_KEY: "sk_test_stack_lane",
  SITE_AUDIT_STRIPE_WEBHOOK_SECRET: "whsec_stack_lane_next,whsec_stack_lane",
  SITE_AUDIT_ACCESS_KEYS: "lane:AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
  SITE_AUDIT_PLANS:
    '[{"id":"standard","amountCents":3900,"currency":"eur","maxPages":100},{"id":"small","amountCents":100,"currency":"eur","maxPages":3}]',
  AUDIT_STEP_DEADLINE_MS: "8000",
  AUDIT_QUEUE_POLL_MS: "1000",
  AUDIT_NOT_READY_DELAY_MS: "2000",
  AUDIT_MIN_INTERVAL_MS: "0",
};

/**
 * Test values for lead link signing and legacy Phoenix token verification.
 * Not production secrets: fixed 32-byte key (`0x11` repeated) and 64-byte ASCII text.
 */
export const LEAD_TEST_SECRETS: Readonly<Record<string, string>> = {
  LEAD_LINK_KEYS: "lane-lead:ERERERERERERERERERERERERERERERERERERERERERE",
  SECRET_KEY_BASE: Str.repeat(64)("s"),
};

/**
 * The monitoring secrets of the lane: test values, not secrets. The fake
 * providers of `support/fakeMonitoring.ts` answer the e-mail API and the
 * resolvers, and the due hook makes a site due at once.
 */
const monitoringLaneEnv: Readonly<Record<string, string>> = {
  ACCESS_DIGEST_KEYS: "lane-a:CwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCwsLCws",
  MONITORING_LINK_KEYS: "lane-l:DAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAw",
  OWNERSHIP_CHALLENGE_KEY: "lane-c:DQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0",
  WEBHOOK_SECRET_KEY: "lane-w:Dg4ODg4ODg4ODg4ODg4ODg4ODg4ODg4ODg4ODg4ODg4",
  EVENT_SECRET_KEYS: "lane-e:Dw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8PDw8",
  ...LEAD_TEST_SECRETS,
  RESEND_API_KEY: "re_stack_lane",
  MONITORING_TEST_HOOKS: "1",
};

/** A new secret of the internal endpoints: 32 random bytes in hexadecimal. */
const internalSecret: Effect.Effect<string> = Effect.map(
  Effect.provide(
    Effect.flatMap(Effect.service(SecureRandom.SecureRandom), (random) => random.randomBytes(32)),
    SecureRandom.layerWebCrypto,
  ),
  (bytes) =>
    Arr.join(
      Arr.map([...bytes], (byte) => Str.padStart(2, "0")(byte.toString(16))),
      "",
    ),
);

/**
 * Normalizes a caller-supplied stage override to DNS-safe characters that
 * match Alchemy `PhysicalName` sanitization and `support/docker.ts`.
 * Returns `None` for empty or punctuation-only values.
 */
const normalizeStageOverride = (raw: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(raw, (value) => {
    const cleaned = Str.replace(
      /^-+|-+$/g,
      "",
    )(Str.replace(/[^a-z0-9-]+/g, "-")(Str.toLowerCase(Str.trim(value))));
    return cleaned === "" ? Option.none() : Option.some(cleaned);
  });

/**
 * Stage name for one parallel test file (at most 20 chars).
 * Hashes both the full override and the file path so long overrides with a
 * shared prefix stay distinct.
 */
const stageForFile = (root: string, file: string, override: Option.Option<string>): string => {
  if (Option.isNone(override)) {
    return laneStage(`${root}:${file}`);
  }
  const hash = Str.slice(
    0,
    6,
  )(Str.padStart(8, "0")((Hash.string(`${override.value}:${file}`) >>> 0).toString(16)));
  return `${Str.slice(0, 13)(override.value)}_${hash}`;
};

/** Unique project name derived from a relative test file path. */
const fileProjectName = (file: string): string =>
  Str.replaceAll("/", ":")(Str.replace(/\.test\.ts$/, "")(Str.replace(/^test\/stack\//, "")(file)));

interface LaneEnvOptions {
  readonly file?: string;
  readonly laneCwdBase?: string;
}

/** The environment of one run (or one parallel file project) of the lane. */
const laneEnv = (
  root: string,
  options: LaneEnvOptions = {},
): Effect.Effect<Readonly<Record<string, string>>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const port = yield* freePort;
    const stripePort = yield* freePort;
    const monitoringPort = yield* freePort;
    const rawOverride = yield* Config.option(Config.String("ALCHEMY_TEST_STAGE")).pipe(
      Effect.orDie,
    );
    const stageOverride = normalizeStageOverride(rawOverride);
    const stage =
      options.file === undefined
        ? Option.getOrElse(stageOverride, () => laneStage(root))
        : stageForFile(root, options.file, stageOverride);
    const laneCwd =
      options.laneCwdBase === undefined ? undefined : `${options.laneCwdBase}/${stage}`;
    return {
      ALCHEMY_TEST_STAGE: stage,
      ...(laneCwd === undefined ? {} : { STACK_LANE_CWD: laneCwd }),
      STACK_GATE_PORT: String(port),
      SCAN_RUNNER_STARTUP_GATE: `http://host.docker.internal:${port}/`,
      STACK_STRIPE_PORT: String(stripePort),
      // The Worker calls the fake Stripe API of the site audit tests (`support/fakeStripe.ts`).
      SITE_AUDIT_STRIPE_API_BASE: `http://127.0.0.1:${stripePort}`,
      ...siteAuditLaneEnv,
      STACK_MONITORING_PORT: String(monitoringPort),
      // The Worker sends the monitoring e-mail and DNS calls to the fake providers.
      MONITORING_TEST_HTTP_BASE: `http://127.0.0.1:${monitoringPort}`,
      ...monitoringLaneEnv,
      // The shared secret of the internal endpoints, new for each run of the lane.
      INTERNAL_API_SECRET: yield* internalSecret,
    };
  });

/**
 * The monitoring secrets of a test stage. Test values, not secrets: each key
 * is 32 bytes of one repeated value (`apps/api/src/monitoring/settings.ts`),
 * and the e-mail API key is a fixed text that no provider accepts.
 */
export const MONITORING_TEST_SECRETS: Readonly<Record<string, string>> = {
  ACCESS_DIGEST_KEYS: `lane:${Str.repeat(43)("A")}`,
  MONITORING_LINK_KEYS: `lane:${Str.repeat(43)("B")}`,
  OWNERSHIP_CHALLENGE_KEY: `lane:${Str.repeat(43)("C")}`,
  WEBHOOK_SECRET_KEY: `lane:${Str.repeat(43)("D")}`,
  EVENT_SECRET_KEYS: `lane:${Str.repeat(43)("E")}`,
  ...LEAD_TEST_SECRETS,
  RESEND_API_KEY: "re_lane_test_value",
};

/** The settings of a lane that are not the same in each lane. */
interface LaneOptions {
  readonly include: ReadonlyArray<string>;
  readonly testTimeout: number;
  readonly hookTimeout: number;
  /** The variables of the lane, from the environment of `laneEnv`. */
  readonly env: (lane: Readonly<Record<string, string>>) => Readonly<Record<string, string>>;
}

/**
 * The Vitest settings of a lane that deploys the stack: one test file at a
 * time, each in its own process, with the environment of `laneEnv`.
 */
interface LaneConfig {
  readonly test: {
    readonly root: string;
    readonly include: Array<string>;
    readonly environment: "node";
    readonly pool: "forks";
    readonly fileParallelism: false;
    readonly testTimeout: number;
    readonly hookTimeout: number;
    readonly env: Record<string, string>;
  };
}

export const laneConfig = (root: string, options: LaneOptions): Effect.Effect<LaneConfig> =>
  Effect.map(Effect.scoped(laneEnv(root)), (lane) => ({
    test: {
      root,
      include: [...options.include],
      environment: "node" as const,
      pool: "forks" as const,
      fileParallelism: false as const,
      testTimeout: options.testTimeout,
      hookTimeout: options.hookTimeout,
      env: { ...options.env(lane) },
    },
  }));

/** The settings of a stack lane that runs each test file in an isolated parallel project. */
interface ParallelLaneOptions {
  readonly files: ReadonlyArray<string>;
  readonly maxWorkers: number;
  readonly testTimeout: number;
  readonly hookTimeout: number;
  readonly setupFiles?: ReadonlyArray<string>;
  readonly sequencer?: TestSequencerConstructor;
  readonly env: (lane: Readonly<Record<string, string>>) => Readonly<Record<string, string>>;
}

interface ParallelLaneProject {
  readonly test: {
    readonly name: string;
    readonly include: Array<string>;
    readonly environment: "node";
    readonly testTimeout: number;
    readonly hookTimeout: number;
    readonly setupFiles?: Array<string>;
    readonly env: Record<string, string>;
  };
}

interface ParallelLaneConfig {
  readonly test: {
    readonly root: string;
    readonly pool: "forks";
    readonly fileParallelism: true;
    readonly maxWorkers: number;
    readonly sequence?: {
      readonly sequencer: TestSequencerConstructor;
    };
    readonly projects: Array<ParallelLaneProject>;
  };
}

export const parallelLaneConfig = (
  root: string,
  options: ParallelLaneOptions,
): Effect.Effect<ParallelLaneConfig> => {
  const laneCwdBase = `${Str.replace(/\/+$/, "")(root)}/.alchemy/lanes`;
  return Effect.map(
    Effect.scoped(
      Effect.forEach(options.files, (file) =>
        Effect.map(laneEnv(root, { file, laneCwdBase }), (lane) => ({
          test: {
            name: fileProjectName(file),
            include: [file],
            environment: "node" as const,
            testTimeout: options.testTimeout,
            hookTimeout: options.hookTimeout,
            ...(options.setupFiles === undefined ? {} : { setupFiles: [...options.setupFiles] }),
            env: { ...options.env(lane) },
          },
        })),
      ),
    ),
    (projects) => ({
      test: {
        root,
        pool: "forks" as const,
        fileParallelism: true as const,
        maxWorkers: options.maxWorkers,
        ...(options.sequencer === undefined ? {} : { sequence: { sequencer: options.sequencer } }),
        projects,
      },
    }),
  );
};
