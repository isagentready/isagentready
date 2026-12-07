/**
 * The `TcpProbe` on Node sockets. A port of `OutboundTransport.tcp_probe/4`:
 * open one TCP connection to the pinned address and close it.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { connect } from "node:net";
import { format, type IpAddress } from "../IpAddress.ts";
import { TcpProbe, TcpProbeError } from "../TcpProbe.ts";
import { nodeErrorReason } from "./NodeHttpClient.ts";

const reasonText = (cause: unknown): string => {
  const reason = nodeErrorReason(cause);
  return reason._tag === "Posix" || reason._tag === "Protocol" ? reason.name : reason.detail;
};

const probe = (
  address: IpAddress,
  port: number,
  timeoutMillis: number,
): Effect.Effect<void, TcpProbeError> =>
  Effect.callback<void, TcpProbeError>((resume) => {
    const socket = connect({
      host: format(address),
      port,
      lookup: (_hostname, _options, callback) => callback(new Error("refused DNS lookup"), "", 4),
    });
    socket.once("connect", () => {
      socket.destroy();
      resume(Effect.void);
    });
    socket.once("error", (cause) => {
      socket.destroy();
      resume(Effect.fail(new TcpProbeError({ reason: reasonText(cause) })));
    });
    return Effect.sync(() => socket.destroy());
  }).pipe(
    Effect.timeoutOrElse({
      duration: timeoutMillis,
      orElse: () => Effect.fail(new TcpProbeError({ reason: "timeout" })),
    }),
  );

export const nodeTcpProbeLayer: Layer.Layer<TcpProbe> = Layer.succeed(TcpProbe)(
  TcpProbe.of({ probe }),
);
