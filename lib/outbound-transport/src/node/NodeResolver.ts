/**
 * The `Resolver` on the DNS client of Node (c-ares). A port of
 * `OutboundTransport.system_family_resolver/2`, which sends A and AAAA
 * queries with `:inet_res`.
 *
 * Both send DNS queries to the name servers of the system and do not read the
 * hosts file. `:inet_res` waits 2 s for each try and tries 3 times, with a
 * longer wait for each try. The resolver below uses the same numbers. NODATA
 * is an empty answer.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Resolver as DnsResolver } from "node:dns/promises";
import { type IpAddress, parseIpv4Strict, parseIpv6Strict } from "../IpAddress.ts";
import { type AddressFamily, Resolver, ResolverError } from "../Resolver.ts";

const errorCode = (cause: unknown): string =>
  cause instanceof Error && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : String(cause);

const parse = (family: AddressFamily, text: string): IpAddress | undefined =>
  family === "inet" ? parseIpv4Strict(text) : parseIpv6Strict(text);

/** A resolver with its own c-ares channel. */
const makeNodeResolver = (
  options: { readonly timeoutMillis?: number; readonly tries?: number } = {},
): Resolver["Service"] => {
  const dns = new DnsResolver({
    timeout: options.timeoutMillis ?? 2_000,
    tries: options.tries ?? 3,
  });
  const resolve = (
    host: string,
    family: AddressFamily,
  ): Effect.Effect<ReadonlyArray<IpAddress>, ResolverError> =>
    Effect.tryPromise({
      try: () => (family === "inet" ? dns.resolve4(host) : dns.resolve6(host)),
      catch: (cause) => new ResolverError({ reason: errorCode(cause) }),
    }).pipe(
      Effect.map((answers): ReadonlyArray<IpAddress> =>
        Arr.flatMap(answers, (answer): ReadonlyArray<IpAddress> => {
          const parsed = parse(family, answer);
          return parsed === undefined ? [] : [parsed];
        }),
      ),
      Effect.catchIf(
        (error) => error.reason === "ENODATA",
        () => Effect.succeed([]),
      ),
    );
  return Resolver.of({ resolve });
};

export const nodeResolverLayer: Layer.Layer<Resolver> = Layer.sync(Resolver)(() =>
  makeNodeResolver(),
);
