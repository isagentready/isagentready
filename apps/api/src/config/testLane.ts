/**
 * The switches that only a test lane may set. Each lane sets
 * `ALCHEMY_TEST_STAGE`; a real deploy does not. A switch that is set outside
 * a test lane stops the deploy, so a wrong variable on a production stage
 * cannot add test rows or a test route.
 */
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** The variable that each test lane sets. */
const TEST_STAGE = "ALCHEMY_TEST_STAGE";

/** Stops the deploy when `name` is set outside a test lane. */
export const requireTestLane = (name: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const stage = yield* Config.option(Config.String(TEST_STAGE));
    if (Option.isNone(stage)) {
      return yield* Effect.die(`${name} is allowed only in a test lane (${TEST_STAGE}).`);
    }
  }).pipe(Effect.orDie);

/** The routes that only a test lane serves. */
export interface TestRoutes {
  /** `/internal/test/scans` (`scanPage/testSeed.ts`) and `/internal/test/page-scans` (`scans/pageTestRoutes.ts`). */
  readonly seedScans: boolean;
}

/** A deploy without test routes. */
export const noTestRoutes: TestRoutes = { seedScans: false };

/** `SCAN_PAGE_TEST_SEED=1` adds the seed route. Outside a test lane, the deploy stops. */
export const testRoutesConfig: Effect.Effect<TestRoutes> = Effect.gen(function* () {
  const seedScans = yield* Config.Boolean("SCAN_PAGE_TEST_SEED").pipe(Config.withDefault(false));
  if (seedScans) {
    yield* requireTestLane("SCAN_PAGE_TEST_SEED");
  }
  return { seedScans };
}).pipe(Effect.orDie);

/** These switches use the value "1" in the runner and rendering code. */
export const testFlag = (name: string): Effect.Effect<boolean, Config.ConfigError> =>
  Effect.gen(function* () {
    const value = yield* Config.String(name).pipe(Config.withDefault(""));
    if (value === "1") {
      yield* requireTestLane(name);
    }
    return value === "1";
  });

/** The runner images enable fixture hosts only in a test lane. */
export const runnerFixturesConfig = testFlag("SCAN_RUNNER_FIXTURES");

/** The renderer can fail its first print when the test hooks are active. */
export const testHooksConfig = Effect.gen(function* () {
  const enabled = yield* testFlag("RENDERING_TEST_HOOKS");
  const failFirst = yield* testFlag("RENDERING_TEST_FAIL_FIRST_PRINT");
  return { enabled, failFirstPrint: enabled && failFirst };
});

/** The audit tests use fixture hosts and a local Stripe service. */
export const siteAuditTestConfig = Effect.gen(function* () {
  const apiBase = yield* Config.option(Config.String("SITE_AUDIT_STRIPE_API_BASE"));
  if (Option.isSome(apiBase)) {
    yield* requireTestLane("SITE_AUDIT_STRIPE_API_BASE");
  }
  const fixtureHosts = yield* runnerFixturesConfig;
  return { stripeApiBase: Option.getOrNull(apiBase), fixtureHosts };
});

/** Expose the outbound runner hooks only in a test lane. */
export const outboundTestHooksConfig = testFlag("OUTBOUND_TEST_HOOKS");
