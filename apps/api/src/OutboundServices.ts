import { WireUnavailable } from "@isagentready/outbound-transport/wire";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { outboundTestHooksConfig } from "./config/testLane.ts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { outboundTestRoutes } from "./outbound/testRoutes.ts";
import { OutboundGateway } from "./outbound/transport.ts";
import { OUTBOUND_HOST_NAME, OutboundRunnerHost } from "./OutboundRunnerHost.ts";

/** The binding of the outbound host objects. The Worker resolves it one time, when it starts. */
export const bindOutboundRunner = Effect.map(
  Effect.all([OutboundRunnerHost, outboundTestHooksConfig]),
  ([hosts, testHooks]) => ({ hosts, testHooks }),
);

type OutboundBindings = Effect.Success<typeof bindOutboundRunner>;

/**
 * Every call goes to the one host object, so one warm container instance
 * serves a batch, and the rate limit per destination host counts every
 * account.
 */
export const outboundGatewayLayer = (
  bindings: OutboundBindings,
): Layer.Layer<OutboundGateway, never, RuntimeContext> =>
  Layer.effect(
    OutboundGateway,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      OutboundGateway.of({
        call: (purpose, call) =>
          bindings.hosts
            .getByName(OUTBOUND_HOST_NAME)
            .call({ purpose, call })
            .pipe(
              Effect.map((answer) => answer.outcome),
              Effect.catchCause(() =>
                Effect.fail(new WireUnavailable({ reason: "the outbound host did not answer" })),
              ),
              Effect.provideContext(context),
            ),
        stats: bindings.hosts
          .getByName(OUTBOUND_HOST_NAME)
          .stats()
          .pipe(
            Effect.catchCause(() =>
              Effect.fail(new WireUnavailable({ reason: "the outbound host did not answer" })),
            ),
            Effect.provideContext(context),
          ),
      }),
    ),
  );

/** The test routes, when the stage has them. */
export const outboundTestRouteLayers = (
  bindings: OutboundBindings,
): ReadonlyArray<typeof outboundTestRoutes> => (bindings.testHooks ? [outboundTestRoutes] : []);
