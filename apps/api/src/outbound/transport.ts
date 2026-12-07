/**
 * The outbound transport of the API Worker. A Worker cannot pin the address
 * of a `fetch`, so each call goes to the outbound host object, which runs it
 * in the outbound runner container. The monitoring code gets an ordinary
 * `OutboundTransport` and sees the same tagged errors.
 */
import { OutboundTransport } from "@isagentready/outbound-transport";
import {
  type WireCallJson,
  wireTransportLayer,
  type WireUnavailable,
} from "@isagentready/outbound-transport/wire";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MonitoringOutbound } from "../monitoring/runtime.ts";
import type { HostStats } from "./host.ts";
import type { OutboundPurpose } from "./purposes.ts";

/** The route to the outbound host object. It gives the JSON of the outcome. */
export class OutboundGateway extends Context.Service<
  OutboundGateway,
  {
    readonly call: (
      purpose: OutboundPurpose,
      call: WireCallJson,
    ) => Effect.Effect<unknown, WireUnavailable>;
    /** The latest measured start and call times of the host object. */
    readonly stats: Effect.Effect<HostStats, WireUnavailable>;
  }
>()("@isagentready/api/OutboundGateway") {}

const transportFor = (gateway: typeof OutboundGateway.Service, purpose: OutboundPurpose) =>
  wireTransportLayer((call) => gateway.call(purpose, call));

/**
 * The transport of one purpose. Each of the four methods goes to the host
 * object with the purpose. The host object checks the purpose and its
 * limits, so a caller cannot widen them.
 */
export const outboundTransportFor = (
  purpose: OutboundPurpose,
): Layer.Layer<OutboundTransport, never, OutboundGateway> =>
  Layer.unwrap(
    Effect.map(Effect.service(OutboundGateway), (gateway) => transportFor(gateway, purpose)),
  );

/** The outbound services that the Worker gives API requests. */
export const outboundRequestLayer = <R>(
  gateway: Layer.Layer<OutboundGateway, never, R>,
): Layer.Layer<OutboundGateway | MonitoringOutbound, never, R> =>
  Layer.effect(
    MonitoringOutbound,
    Effect.map(Effect.service(OutboundGateway), (host) => ({
      transport: (purpose) => transportFor(host, purpose),
    })),
  ).pipe(Layer.provideMerge(gateway));
