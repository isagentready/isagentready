import * as Cloudflare from "@alchemy.run/cloudflare";
import { OutboundRunner } from "@isagentready/scan-runner/outbound-runner";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import { counterStoreOf } from "./counterStore.ts";
import { OutboundRunnerFailed } from "./outbound/errors.ts";
import {
  type HostAnswer,
  type HostStats,
  makeOutboundHost,
  type OutboundRunnerPort,
} from "./outbound/host.ts";
import { outboundHostSettings } from "./outbound/settings.ts";
import { outboundStart } from "./outbound/start.ts";
import { describeError } from "./scans/runnerStart.ts";

/**
 * The Durable Object in front of the outbound runner container. The API
 * Worker sends every outbound call to one object (`OUTBOUND_HOST_NAME`), so
 * one warm container instance serves a batch of calls. `outbound/host.ts`
 * holds the program: the purposes, the limits, the rate limit per
 * destination host and the warm window.
 */
export class OutboundRunnerHost extends Cloudflare.DurableObject<
  OutboundRunnerHost,
  {
    call: (request: {
      readonly purpose: string;
      readonly call: unknown;
    }) => Effect.Effect<HostAnswer, never, RuntimeContext>;
    /** The latest measured start and call times, for the stack lane. */
    stats: () => Effect.Effect<HostStats, never, RuntimeContext>;
  }
>()("OutboundRunnerHost") {}

/** The name of the one host object. */
export const OUTBOUND_HOST_NAME = "outbound";

export const OutboundRunnerHostLive = OutboundRunnerHost.make(
  Effect.map(
    Effect.all([
      OutboundRunner,
      Cloudflare.DurableObjectState,
      // `OUTBOUND_WARM_MS` and `OUTBOUND_READY_WAIT_MS`. Production uses the defaults.
      outboundHostSettings,
    ]),
    ([container, state, settings]) => {
      const destroy = container.destroy().pipe(Effect.ignore);
      const runner: OutboundRunnerPort<RuntimeContext> = {
        running: container.running.pipe(Effect.orElseSucceed(() => false)),
        start: outboundStart(container, destroy, settings),
        call: (call) =>
          container
            .outbound(call)
            .pipe(
              Effect.mapError(
                (error) => new OutboundRunnerFailed({ reason: describeError(error) }),
              ),
            ),
        destroy,
      };
      const store = counterStoreOf(state.storage);
      const storage = {
        ...store,
        getAlarm: Effect.map(state.storage.getAlarm(), (alarm) => alarm ?? null),
        setAlarm: (at: number) => state.storage.setAlarm(at),
      };
      return Effect.map(makeOutboundHost(runner, storage, settings), (host) => ({
        call: (request: { readonly purpose: string; readonly call: unknown }) =>
          Effect.tap(host.call(request), (answer) =>
            // The numbers of docs/architecture/scan-pipeline.md, section "Outbound runner".
            Effect.logInfo("Outbound host").pipe(
              Effect.annotateLogs({
                purpose: request.purpose,
                startMs: answer.startMs ?? "warm",
                callMs: answer.callMs ?? "refused",
              }),
            ),
          ),
        stats: () => host.stats,
        alarm: () => host.alarm,
      }));
    },
  ),
);
