/**
 * The network of `pnpm scan --allow-private-network`: a scan of a site on this
 * machine or on a private network, for example a preview in a CI job.
 *
 * The flag trusts one address: the address of the host in the scanned URL. A
 * redirect or a link to another private address is still refused. The host
 * name resolves through the system, so `localhost` and the names of the hosts
 * file work. Each other name uses the DNS client of the scan runner.
 */
import { lookup } from "node:dns/promises";
import {
  localOutboundTransportLayer,
  type OutboundTransport,
} from "@isagentready/outbound-transport";
import { type IpAddress, parseAddress } from "@isagentready/outbound-transport/ip-address";
import {
  nodeHttpClientLayer,
  nodeOutboundTransportLayer,
  nodeResolverLayer,
  nodeTcpProbeLayer,
} from "@isagentready/outbound-transport/node";
import { Resolver } from "@isagentready/outbound-transport/resolver";
import { TcpProbe } from "@isagentready/outbound-transport/tcp-probe";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** The transport of a scan, and the addresses that pass its address policy. */
export interface ScanNetwork {
  readonly transport: Layer.Layer<OutboundTransport>;
  readonly trustedAddresses: ReadonlyArray<IpAddress>;
}

const probeTimeoutMillis = 2_000;

/** The host of a URL without the brackets of an IPv6 address and without the final dot. */
const hostName = (hostname: string): string =>
  Str.toLowerCase(Str.replace(Str.replace(hostname, /^\[|\]$/g, ""), /\.$/, ""));

/** The addresses of a host in the order of the system. A failed lookup gives none. */
const systemAddresses = (host: string): Effect.Effect<ReadonlyArray<IpAddress>> =>
  Effect.tryPromise(() => lookup(host, { all: true, verbatim: true })).pipe(
    Effect.map((entries) =>
      Arr.flatMap(entries, ({ address }) => {
        const parsed = parseAddress(address);
        return parsed === undefined ? [] : [parsed];
      }),
    ),
    Effect.orElseSucceed(() => []),
  );

/**
 * The address of the host that accepts a connection. A development server
 * often listens on one of `127.0.0.1` and `::1` only. Without an answer, the
 * first address, so the page fetch gives the reason.
 */
const reachableAddress = (host: string, port: number): Effect.Effect<Option.Option<IpAddress>> =>
  Effect.gen(function* () {
    const probe = yield* TcpProbe;
    const addresses = yield* systemAddresses(host);
    const reachable = yield* Effect.findFirst(addresses, (address) =>
      probe.probe(address, port, probeTimeoutMillis).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ),
    );
    return Option.orElse(reachable, () => Arr.head(addresses));
  }).pipe(Effect.provide(nodeTcpProbeLayer));

/** The resolver that gives `address` for `host`, and the DNS answer for each other name. */
const pinnedResolverLayer = (host: string, address: IpAddress): Layer.Layer<Resolver> =>
  Layer.effect(
    Resolver,
    Effect.map(Resolver, (dns) =>
      Resolver.of({
        resolve: (name, family) =>
          hostName(name) === host
            ? Effect.succeed(address.family === family ? [address] : [])
            : dns.resolve(name, family),
      }),
    ),
  ).pipe(Layer.provide(nodeResolverLayer));

const defaultPorts: Readonly<Record<string, number>> = { "http:": 80, "https:": 443 };

/** The network for a scan of `url`, which can be on a private address. */
export const privateNetwork = (url: string): Effect.Effect<ScanNetwork> =>
  Effect.gen(function* () {
    const parsed = URL.parse(url);
    const port = Number(parsed?.port) || defaultPorts[parsed?.protocol ?? ""];
    const host = hostName(parsed?.hostname ?? "");
    const address =
      port === undefined || host === "" ? Option.none() : yield* reachableAddress(host, port);
    return Option.match(address, {
      // The checks of the normal transport give the reason of the refusal.
      onNone: (): ScanNetwork => ({ transport: nodeOutboundTransportLayer, trustedAddresses: [] }),
      onSome: (trusted): ScanNetwork => ({
        transport: localOutboundTransportLayer.pipe(
          Layer.provide(
            Layer.mergeAll(
              nodeHttpClientLayer,
              pinnedResolverLayer(host, trusted),
              nodeTcpProbeLayer,
            ),
          ),
        ),
        trustedAddresses: [trusted],
      }),
    });
  });
