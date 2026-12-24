/**
 * The services of monitoring for one request of the API.
 *
 * - `MonitoringRuntime` holds the services that `packages/monitoring` asks
 *   the caller for, and the parsed secrets. The Worker builds it from its
 *   bindings (`MonitoringServices.ts`). The secrets stay a `Result`: a bad
 *   secret disables only the actions that need it.
 * - `MonitoringOutbound` gives the outbound transport of one purpose. The
 *   Worker binds it to `outboundTransportFor` of the outbound runner.
 *
 * Both services are optional for a request. A handler that needs a missing
 * service answers `503` with a problem, so a deployment without the runtime
 * or the transport keeps the rest of the API.
 */
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { DnsResolver } from "@isagentready/monitoring/DnsOwnership";
import type { InvalidSecrets } from "@isagentready/monitoring/Errors";
import { MonitoringSecrets, type MonitoringSecretsShape } from "@isagentready/monitoring/Secrets";
import type {
  AccessRateLimiter,
  ConfirmationLimiter,
  Mailer,
  MonitoringConfig,
  SecurityReporter,
  Throttle,
  WebsiteDirectory,
} from "@isagentready/monitoring/Services";
import type { OutboundTransport } from "@isagentready/outbound-transport";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { problem } from "../http/frame/problem.ts";
import type { OutboundPurpose } from "../outbound/purposes.ts";
import type { MonitoringJobs } from "./messages.ts";

export type { OutboundPurpose } from "../outbound/purposes.ts";

/** The services of the runtime that need no secret. */
export type MonitoringBaseServices =
  | MonitoringAccess
  | MonitoringJobs
  | MonitoringConfig
  | Throttle
  | AccessRateLimiter
  | ConfirmationLimiter
  | WebsiteDirectory
  | SecurityReporter
  | DnsResolver
  | Mailer;

export class MonitoringRuntime extends Context.Service<
  MonitoringRuntime,
  {
    readonly services: Context.Context<MonitoringBaseServices>;
    readonly secrets: Result.Result<MonitoringSecretsShape, InvalidSecrets>;
  }
>()("@isagentready/api/MonitoringRuntime") {}

export class MonitoringOutbound extends Context.Service<
  MonitoringOutbound,
  { readonly transport: (purpose: OutboundPurpose) => Layer.Layer<OutboundTransport> }
>()("@isagentready/api/MonitoringOutbound") {}

/** The answer when a service of monitoring is missing on this deployment. */
export const monitoringUnavailable = (path: string): HttpServerResponse.HttpServerResponse =>
  problem(path, 503, "monitoring_unavailable", {
    detail: "Monitoring is not available on this deployment.",
  });

/** A missing service of monitoring. The handler answers it with `monitoringUnavailable`. */
export interface Unavailable {
  readonly _tag: "Unavailable";
}

const UNAVAILABLE: Unavailable = { _tag: "Unavailable" };

/** Runs `effect` with the services of the runtime, or gives `Unavailable`. */
export const withRuntime = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A | Unavailable, E, Exclude<R, MonitoringBaseServices>> =>
  Effect.flatMap(
    Effect.serviceOption(MonitoringRuntime),
    (runtime): Effect.Effect<A | Unavailable, E, Exclude<R, MonitoringBaseServices>> =>
      Option.isNone(runtime)
        ? Effect.succeed(UNAVAILABLE)
        : Effect.provideContext(effect, runtime.value.services),
  );

/** Runs `effect` with the services and the secrets of the runtime, or gives `Unavailable`. */
export const withSecrets = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A | Unavailable, E, Exclude<R, MonitoringBaseServices | MonitoringSecrets>> =>
  Effect.flatMap(
    Effect.serviceOption(MonitoringRuntime),
    (
      runtime,
    ): Effect.Effect<
      A | Unavailable,
      E,
      Exclude<R, MonitoringBaseServices | MonitoringSecrets>
    > => {
      if (Option.isNone(runtime) || Result.isFailure(runtime.value.secrets)) {
        return Effect.succeed(UNAVAILABLE);
      }
      return Effect.provideContext(
        effect,
        Context.add(runtime.value.services, MonitoringSecrets, runtime.value.secrets.success),
      );
    },
  );

/** Runs `effect` with the transport of `purpose`, or gives `Unavailable`. */
export const withOutbound = <A, E, R>(
  purpose: OutboundPurpose,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A | Unavailable, E, Exclude<R, OutboundTransport>> =>
  Effect.flatMap(
    Effect.serviceOption(MonitoringOutbound),
    (outbound): Effect.Effect<A | Unavailable, E, Exclude<R, OutboundTransport>> =>
      Option.isNone(outbound)
        ? Effect.succeed(UNAVAILABLE)
        : Effect.provide(effect, outbound.value.transport(purpose)),
  );

/** True for the marker of a missing service. */
export const isUnavailable = (value: unknown): value is Unavailable =>
  typeof value === "object" && value !== null && Reflect.get(value, "_tag") === "Unavailable";
