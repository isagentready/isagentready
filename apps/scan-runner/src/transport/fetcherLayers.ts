/**
 * The pinned outbound transport and the scanner fetcher of a container
 * program. The scan runner, the tool runner and the audit runner build them
 * the same way, so each sends each request through the same address policy and limits.
 */
import type { OutboundTransport } from "@isagentready/outbound-transport";
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import {
  Fetcher,
  fetcherLayer,
  type OutboundTransport as ScannerTransport,
} from "@isagentready/scanner/fetcher";
import * as Layer from "effect/Layer";
import { scannerTransportLayer } from "../scan/transportAdapter.ts";
import { pinnedTransport } from "./pinnedTransport.ts";

interface FetcherLayers {
  /** Addresses that pass the address policy: the fixture address in fixture mode, else none. */
  readonly trustedAddresses: ReadonlyArray<IpAddress>;
  /** The fetcher, the pinned transport, and the scanner transport on it (the audit engine needs it). */
  readonly layer: Layer.Layer<Fetcher | OutboundTransport | ScannerTransport>;
}

/**
 * The fetcher on the pinned transport. Fixture mode keeps the address policy
 * and replaces only the socket, the DNS and the probe.
 */
export const fetcherLayers = (fixtures: boolean): FetcherLayers => {
  const transport = pinnedTransport(
    fixtures ? { _tag: "Fixtures", relay: null } : { _tag: "Production" },
  );
  return {
    trustedAddresses: transport.trustedAddresses,
    layer: fetcherLayer().pipe(
      Layer.provideMerge(scannerTransportLayer({ trustedAddresses: transport.trustedAddresses })),
      Layer.provideMerge(transport.layer),
    ),
  };
};
