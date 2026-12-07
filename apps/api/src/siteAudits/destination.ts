/**
 * The destination check of a checkout (`OutboundTransport.validate_url/1`):
 * the host of the order URL must resolve, and every address must be
 * globally routable. The Worker asks a DNS over HTTPS resolver; it never
 * fetches the audited site. The crawl checks each address again in the
 * container on the pinned transport, so this check only refuses an order
 * early, before a payment.
 */
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import { parseUri } from "@isagentready/scanner/uri";
import { DestinationRefused } from "@isagentready/site-audits/errors";
import { DestinationCheck } from "@isagentready/site-audits/orders";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const DnsAnswer = Schema.Struct({
  Status: Schema.Int,
  Answer: Schema.optionalKey(
    Schema.Array(Schema.Struct({ type: Schema.Int, data: Schema.String })),
  ),
});

/** The resolver of the check. */
const RESOLVER = "https://cloudflare-dns.com/dns-query";

/** The record types of an address: A and AAAA. */
const addressTypes: ReadonlyArray<readonly [string, number]> = [
  ["A", 1],
  ["AAAA", 28],
];

const lookup = (client: HttpClient.HttpClient, host: string, type: string, code: number) =>
  HttpClientRequest.get(RESOLVER).pipe(
    HttpClientRequest.setUrlParams({ name: host, type }),
    HttpClientRequest.accept("application/dns-json"),
    client.execute,
    Effect.flatMap(HttpClientResponse.schemaBodyJson(DnsAnswer)),
    Effect.map((answer) =>
      answer.Status === 0
        ? Arr.flatMap(answer.Answer ?? [], (record) => (record.type === code ? [record.data] : []))
        : [],
    ),
  );

const routable = (text: string): boolean => {
  const address = parseAddress(text);
  return address !== undefined && globallyRoutable(address);
};

/**
 * The check on a DNS over HTTPS resolver. `fixtureHosts`: the stack lane
 * sets it, and a host below `.fixture.test` then passes without a lookup,
 * as the fixture resolver of the runner container answers it.
 */
export const dohDestinationCheck = (options: {
  readonly fixtureHosts: boolean;
}): Layer.Layer<DestinationCheck, never, HttpClient.HttpClient> =>
  Layer.effect(
    DestinationCheck,
    Effect.map(Effect.service(HttpClient.HttpClient), (client) =>
      DestinationCheck.of({
        validate: (url) =>
          Effect.gen(function* () {
            const host = Str.toLowerCase(parseUri(url).host ?? "");
            if (options.fixtureHosts && Str.endsWith(".fixture.test")(host)) {
              return;
            }
            const literal = Str.replace(/^\[(.*)\]$/, "$1")(host);
            if (parseAddress(literal) !== undefined) {
              return routable(literal) ? undefined : yield* new DestinationRefused();
            }
            const addresses = Arr.flatten(
              yield* Effect.forEach(
                addressTypes,
                ([type, code]) => lookup(client, host, type, code),
                {
                  concurrency: 2,
                },
              ),
            );
            if (addresses.length === 0 || !Arr.every(addresses, routable)) {
              return yield* new DestinationRefused();
            }
          }).pipe(
            Effect.timeoutOrElse({
              duration: "5 seconds",
              orElse: () => Effect.fail(new DestinationRefused()),
            }),
            Effect.catchCause(() => Effect.fail(new DestinationRefused())),
          ),
      }),
    ),
  );
