/**
 * Test doubles for the three seams: a scripted HTTP client, a resolver from a
 * table, and a TCP probe that records its calls.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  type ClientReason,
  HttpClient,
  HttpClientError,
  type RequestSpec,
  type ResponseEvent,
  type ResponseHeader,
} from "../../src/HttpClient.ts";
import { type IpAddress, parseAddress } from "../../src/IpAddress.ts";
import { type OutboundTransport, outboundTransportLayer } from "../../src/OutboundTransport.ts";
import { type AddressFamily, Resolver, ResolverError } from "../../src/Resolver.ts";
import { TcpProbe, TcpProbeError } from "../../src/TcpProbe.ts";

const encoder = new TextEncoder();

export const address = (text: string): IpAddress => {
  const parsed = parseAddress(text);
  if (parsed === undefined) return Effect.runSync(Effect.die(new Error(`not an address: ${text}`)));
  return parsed;
};

export const header = (name: string, value: string | Uint8Array): ResponseHeader => [
  name,
  typeof value === "string" ? encoder.encode(value) : value,
];

/** One read of a scripted connection: a batch of events, or a failed read. */
type Read =
  | { readonly kind: "events"; readonly events: ReadonlyArray<ResponseEvent> }
  | { readonly kind: "fail"; readonly reason: ClientReason };

export const events = (...batch: ReadonlyArray<ResponseEvent>): Read => ({
  kind: "events",
  events: batch,
});
export const failRead = (reason: ClientReason): Read => ({ kind: "fail", reason });

/** The answer of one scripted attempt: an open failure, or the reads. A read after the last one never ends. */
export type Reply =
  | {
      readonly kind: "openError";
      readonly reason: ClientReason;
      readonly stage?: "connect" | "request";
    }
  | { readonly kind: "reads"; readonly reads: ReadonlyArray<Read> };

export const reads = (...batches: ReadonlyArray<Read>): Reply => ({
  kind: "reads",
  reads: batches,
});

export const openError = (
  reason: ClientReason,
  stage: "connect" | "request" = "connect",
): Reply => ({
  kind: "openError",
  reason,
  stage,
});

/** One complete response in one read. */
export const respond = (
  status: number,
  headers: ReadonlyArray<ResponseHeader> = [],
  body: string | Uint8Array = "",
): Reply => {
  const bytes = typeof body === "string" ? encoder.encode(body) : body;
  return reads(
    events(
      { type: "status", status },
      { type: "headers", headers },
      ...(bytes.length > 0 ? [{ type: "data" as const, data: bytes }] : []),
      { type: "done" },
    ),
  );
};

interface ClientLog {
  readonly specs: Array<RequestSpec>;
  readonly closed: Array<number>;
}

/** A client that answers each attempt with `script(spec, index)`. */
export const scriptedClient = (
  script: (spec: RequestSpec, index: number) => Reply,
): { readonly layer: Layer.Layer<HttpClient>; readonly log: ClientLog } => {
  const log: ClientLog = { specs: [], closed: [] };
  const layer = Layer.succeed(HttpClient)(
    HttpClient.of({
      open: (spec) =>
        Effect.suspend(() => {
          const index = log.specs.length;
          log.specs.push(spec);
          const reply = script(spec, index);
          if (reply.kind === "openError") {
            return Effect.fail(
              new HttpClientError({ stage: reply.stage ?? "connect", reason: reply.reason }),
            );
          }
          let next = 0;
          return Effect.succeed({
            recv: () =>
              Effect.suspend(() => {
                const batch = reply.reads[next];
                next += 1;
                if (batch === undefined) return Effect.never;
                return batch.kind === "events"
                  ? Effect.succeed(batch.events)
                  : Effect.fail(new HttpClientError({ stage: "recv", reason: batch.reason }));
              }),
            close: Effect.sync(() => {
              log.closed.push(index);
            }),
          });
        }),
    }),
  );
  return { layer, log };
};

interface ResolverLog {
  readonly queries: Array<readonly [string, AddressFamily]>;
}

/** A resolver from a table of host names. A missing host fails both families. */
export const tableResolver = (
  table: Readonly<Record<string, ReadonlyArray<string>>>,
): { readonly layer: Layer.Layer<Resolver>; readonly log: ResolverLog } => {
  const log: ResolverLog = { queries: [] };
  const layer = Layer.succeed(Resolver)(
    Resolver.of({
      resolve: (host, family) =>
        Effect.suspend(() => {
          log.queries.push([host, family]);
          const entries = table[host];
          if (entries === undefined) return Effect.fail(new ResolverError({ reason: "nxdomain" }));
          return Effect.succeed(
            Arr.filter(Arr.map(entries, address), (entry) => entry.family === family),
          );
        }),
    }),
  );
  return { layer, log };
};

/** A resolver that answers every host with one address. */
export const constantResolver = (text: string): Layer.Layer<Resolver> => {
  const answer = address(text);
  return functionResolver((_host, family) =>
    Effect.succeed(answer.family === family ? [answer] : []),
  );
};

/** A resolver from a function of the host and the family. */
export const functionResolver = (
  resolve: (
    host: string,
    family: AddressFamily,
  ) => Effect.Effect<ReadonlyArray<IpAddress>, ResolverError>,
): Layer.Layer<Resolver> => Layer.succeed(Resolver)(Resolver.of({ resolve }));

const refusingProbe: Layer.Layer<TcpProbe> = Layer.succeed(TcpProbe)(
  TcpProbe.of({ probe: () => Effect.fail(new TcpProbeError({ reason: "econnrefused" })) }),
);

/** The transport on the given seams. */
export const transportLayer = (
  client: Layer.Layer<HttpClient>,
  resolver: Layer.Layer<Resolver>,
  probe: Layer.Layer<TcpProbe> = refusingProbe,
  transport: typeof outboundTransportLayer = outboundTransportLayer,
): Layer.Layer<OutboundTransport> =>
  transport.pipe(Layer.provide(Layer.mergeAll(client, resolver, probe)));
