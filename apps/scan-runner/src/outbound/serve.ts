/**
 * One call of the transport wire on the pinned transport of the container.
 * The host object in the API Worker checks the purpose and the limits of
 * each call before it sends the call here.
 */
import { OutboundTransport, type OutboundTransportShape } from "@isagentready/outbound-transport";
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import {
  decodeWireCall,
  encodeWireOutcome,
  serveWireCall,
  type WireOutcomeJson,
} from "@isagentready/outbound-transport/wire";
import * as Effect from "effect/Effect";

/**
 * The server of the calls. `trustedAddresses` comes from the container
 * mode, never from the call. A value that is not a call gets `undefined`.
 */
export const serveOutbound =
  (
    transport: OutboundTransportShape,
    trustedAddresses: ReadonlyArray<IpAddress>,
  ): ((json: unknown) => Effect.Effect<WireOutcomeJson | undefined>) =>
  (json) =>
    Effect.gen(function* () {
      const call = yield* decodeWireCall(json);
      if (call === undefined) {
        return undefined;
      }
      return yield* encodeWireOutcome(yield* serveWireCall(call, { trustedAddresses }));
    }).pipe(Effect.provideService(OutboundTransport, transport));
