/**
 * The TCP probe seam: one TCP connection test to a pinned address. A port of
 * the `:tcp_probe` option of `OutboundTransport.tcp_reachable?/2`.
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { IpAddress } from "./IpAddress.ts";

export class TcpProbeError extends Schema.TaggedError<TcpProbeError>()(
  "@isagentready/outbound-transport/TcpProbeError",
  { reason: Schema.String },
) {}

export interface TcpProbeShape {
  /** Opens and closes one TCP connection. Succeeds when the connection opens in time. */
  readonly probe: (
    address: IpAddress,
    port: number,
    timeoutMillis: number,
  ) => Effect.Effect<void, TcpProbeError>;
}

export class TcpProbe extends Context.Service<TcpProbe, TcpProbeShape>()(
  "@isagentready/outbound-transport/TcpProbe",
) {}
