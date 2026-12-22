import { toolLimits } from "@isagentready/tools/quota";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ToolLimits } from "./tools/quota.ts";
import { leaseName, ToolRunLeases } from "./tools/lease.ts";
import { ToolRunnerGateway } from "./tools/run.ts";
import { ToolRunLease } from "./ToolRunLease.ts";
import { defaultToolRunLimits, ToolRunnerHost, type ToolRunLimits } from "./ToolRunnerHost.ts";

/** The wait for a ready tool runner. A test stage can shorten it; the default is 20 seconds. */
const readyWaitConfig = Config.Int("TOOL_READY_WAIT_MS").pipe(
  Config.withDefault(defaultToolRunLimits.readyWaitMs),
);

/** The hourly fetch limit per address. The stack lane lowers it to test the quota. */
const toolFetchLimitConfig = Config.Int("TOOL_FETCH_LIMIT_PER_IP").pipe(
  Config.withDefault(toolLimits.fetch.perIp),
);

/** The limits of the tool buckets, read one time when the Worker starts. */
export const toolQuotaLimits: Effect.Effect<ToolLimits, Config.ConfigError> = Effect.map(
  toolFetchLimitConfig,
  (perIp) => ({ ...toolLimits, fetch: { ...toolLimits.fetch, perIp } }),
);

/** The limits of each tool run, read one time when the Worker starts. */
export const toolRunLimits: Effect.Effect<ToolRunLimits, Config.ConfigError> = Effect.map(
  readyWaitConfig,
  (readyWaitMs) => ({ ...defaultToolRunLimits, readyWaitMs }),
);

/** The binding of the tool runner hosts. The Worker resolves it one time, when it starts. */
export const bindToolRunner = Effect.map(
  Effect.all([ToolRunnerHost, ToolRunLease]),
  ([hosts, leases]) => ({
    hosts,
    leases,
  }),
);

type ToolBindings = Effect.Success<typeof bindToolRunner>;

/**
 * Each run goes to a new host object with a random name, so each run has its
 * own container instance.
 */
export const toolRunnerGatewayLayer = (
  bindings: ToolBindings,
  limits: ToolRunLimits,
): Layer.Layer<ToolRunnerGateway, never, RuntimeContext | SecureRandom.SecureRandom> =>
  Layer.effect(
    ToolRunnerGateway,
    Effect.map(Effect.context<RuntimeContext | SecureRandom.SecureRandom>(), (context) =>
      ToolRunnerGateway.of({
        run: (run, leaseId) =>
          Effect.flatMap(SecureRandom.SecureRandom, (random) => random.uuidV4()).pipe(
            Effect.flatMap((name) =>
              bindings.hosts.getByName(name).runTool({ run, limits, leaseId }),
            ),
            Effect.provideContext(context),
          ),
      }),
    ),
  );

/** One lease object per client address. */
export const toolRunLeasesLayer = (
  bindings: ToolBindings,
): Layer.Layer<ToolRunLeases, never, RuntimeContext> =>
  Layer.effect(
    ToolRunLeases,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      ToolRunLeases.of({
        acquire: (address, leaseId) =>
          bindings.leases
            .getByName(leaseName(address))
            .acquire(leaseId)
            .pipe(Effect.provideContext(context)),
        end: (address, leaseId) =>
          bindings.leases
            .getByName(leaseName(address))
            .end(leaseId)
            .pipe(Effect.provideContext(context)),
        release: (address, leaseId) =>
          bindings.leases
            .getByName(leaseName(address))
            .release({ leaseId, containerGone: false })
            .pipe(Effect.provideContext(context)),
      }),
    ),
  );
