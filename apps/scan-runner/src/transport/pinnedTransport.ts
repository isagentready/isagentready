/**
 * The pinned outbound transport of a container program. Every runner builds
 * it here, so each request goes through the same address policy and limits.
 */
import { type OutboundTransport, outboundTransportLayer } from "@isagentready/outbound-transport";
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import { nodeOutboundTransportLayer } from "@isagentready/outbound-transport/node";
import * as Layer from "effect/Layer";
import {
  fixtureHttpClientLayer,
  fixtureResolverLayer,
  fixtureTcpProbeLayer,
  loopback,
} from "../fixtures/fixtureSites.ts";
import { relayHttpClientLayer } from "../fixtures/relay.ts";

/**
 * The transport mode of a container program. Only the fixture mode can have
 * a relay, so a program without the fixture switch has no relay.
 */
type TransportMode =
  | { readonly _tag: "Production" }
  | {
      readonly _tag: "Fixtures";
      /** The base URL of the test server for the relay hosts, or `null` for no relay. */
      readonly relay: string | null;
    };

/**
 * The mode of the container settings. `SCAN_RUNNER_FIXTURES=1` turns on the
 * fixture mode. The start gate URL is the base of the relay, only in the
 * fixture mode.
 */
export const transportMode = (settings: {
  readonly fixtures: string;
  readonly gate: string;
}): TransportMode =>
  settings.fixtures !== "1"
    ? { _tag: "Production" }
    : { _tag: "Fixtures", relay: settings.gate === "" ? null : settings.gate };

interface PinnedTransport {
  /** Addresses that pass the address policy: the fixture address in fixture mode, else none. */
  readonly trustedAddresses: ReadonlyArray<IpAddress>;
  readonly layer: Layer.Layer<OutboundTransport>;
}

/**
 * The transport of a mode. Fixture mode keeps the address policy and
 * replaces only the socket, the DNS and the probe. With a relay, fixture
 * mode also sends the relay hosts to the test server (`fixtures/relay.ts`).
 */
export const pinnedTransport = (mode: TransportMode): PinnedTransport => {
  switch (mode._tag) {
    case "Production":
      return { trustedAddresses: [], layer: nodeOutboundTransportLayer };
    case "Fixtures": {
      const client =
        mode.relay === null
          ? fixtureHttpClientLayer
          : relayHttpClientLayer(mode.relay, fixtureHttpClientLayer);
      return {
        trustedAddresses: [loopback],
        layer: outboundTransportLayer.pipe(
          Layer.provide(Layer.mergeAll(client, fixtureResolverLayer, fixtureTcpProbeLayer)),
        ),
      };
    }
    default: {
      const unknownMode: never = mode;
      return unknownMode;
    }
  }
};
