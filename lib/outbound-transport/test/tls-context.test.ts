/**
 * Verifies that `NodeHttpClient` passes a cached `SecureContext` to real
 * `tls.connect` calls: default clients share one context, each custom-CA
 * client reuses its own context, and separate custom clients stay isolated.
 */
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ConnectionOptions, SecureContext, TLSSocket } from "node:tls";
import { vi } from "vite-plus/test";
import { bytesText } from "../src/Bytes.ts";
import { elixirTerm } from "../src/Errors.ts";
import { HttpClient } from "../src/HttpClient.ts";
import { makeNodeHttpClient } from "../src/node/NodeHttpClient.ts";
import { nodeTcpProbeLayer } from "../src/node/NodeTcpProbe.ts";
import {
  OutboundTransport,
  outboundTransportLayer,
  type TransportOptions,
  type TransportResponse,
} from "../src/OutboundTransport.ts";
import { address, tableResolver } from "./support/fakes.ts";
import { readRequest, selfSignedCertificate, tlsServer, write } from "./support/servers.ts";

type TlsModule = typeof import("node:tls");

const recorded = vi.hoisted(() => {
  const contexts: Array<SecureContext | undefined> = [];
  return {
    contexts,
    createdCount: 0,
  };
});

vi.mock("node:tls", (importOriginal) =>
  importOriginal<TlsModule>().then((original) => ({
    ...original,
    createSecureContext: (
      options?: Parameters<TlsModule["createSecureContext"]>[0],
    ): SecureContext => {
      recorded.createdCount += 1;
      return original.createSecureContext(options);
    },
    connect: (options: ConnectionOptions): TLSSocket => {
      recorded.contexts.push(options.secureContext);
      return original.connect(options);
    },
  })),
);

const loopback = address("127.0.0.1");
const certificate = await selfSignedCertificate("tls.test");

const localResolver = tableResolver({
  "tls.test": ["127.0.0.1"],
  "other.test": ["127.0.0.1"],
}).layer;

const defaults: TransportOptions = {
  trustedAddresses: [loopback],
  connectTimeoutMillis: 500,
  receiveTimeoutMillis: 1_000,
  maxRedirects: 0,
  maxRetries: 0,
};

const transportLayer = (client: HttpClient["Service"]): Layer.Layer<OutboundTransport> =>
  outboundTransportLayer.pipe(
    Layer.provide(
      Layer.mergeAll(Layer.succeed(HttpClient)(client), localResolver, nodeTcpProbeLayer),
    ),
  );

const send = (
  url: string,
  client: HttpClient["Service"],
): Effect.Effect<TransportResponse | string> =>
  Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    return yield* transport
      .request(url, "GET", defaults)
      .pipe(Effect.catch((error) => Effect.succeed(elixirTerm(error))));
  }).pipe(Effect.provide(transportLayer(client)));

const summary = (response: TransportResponse | string): unknown =>
  typeof response === "string" ? response : [response.status, bytesText(response.body)];

beforeEach(() => {
  recorded.contexts.length = 0;
  recorded.createdCount = 0;
});

describe("NodeHttpClient TLS SecureContext caching", () => {
  it.live(
    "shares one default SecureContext across default clients and isolates each custom-CA client",
    () =>
      Effect.gen(function* () {
        const server = yield* tlsServer(certificate, (socket) =>
          Effect.andThen(
            readRequest(socket),
            write(socket, "HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\nsecure"),
          ),
        );

        const defaultOne = makeNodeHttpClient();
        const defaultTwo = makeNodeHttpClient();
        const customOne = makeNodeHttpClient({ certificateAuthorities: [certificate.cert] });
        const customTwo = makeNodeHttpClient({ certificateAuthorities: [certificate.cert] });
        expect(recorded.createdCount).toBe(0);

        // Default clients reject the self-signed test server, but both call tls.connect with the shared context.
        expect(yield* send(`https://tls.test:${server.port}/d1`, defaultOne)).toBe(
          "%Req.TransportError{reason: :tls_error}",
        );
        expect(yield* send(`https://tls.test:${server.port}/d2`, defaultTwo)).toBe(
          "%Req.TransportError{reason: :tls_error}",
        );

        // One custom-CA client reuses its own context across multiple HTTPS requests.
        expect(summary(yield* send(`https://tls.test:${server.port}/c1a`, customOne))).toEqual([
          200,
          "secure",
        ]);
        expect(summary(yield* send(`https://127.0.0.1:${server.port}/c1b`, customOne))).toEqual([
          200,
          "secure",
        ]);
        expect(yield* send(`https://other.test:${server.port}/c1c`, customOne)).toBe(
          "%Req.TransportError{reason: :tls_error}",
        );

        // A second custom-CA client creates and reuses its own distinct context.
        expect(summary(yield* send(`https://tls.test:${server.port}/c2a`, customTwo))).toEqual([
          200,
          "secure",
        ]);
        expect(summary(yield* send(`https://tls.test:${server.port}/c2b`, customTwo))).toEqual([
          200,
          "secure",
        ]);

        const [defaultCtx1, defaultCtx2, custom1a, custom1b, custom1c, custom2a, custom2b] =
          recorded.contexts;

        expect(recorded.contexts.length).toBe(7);
        expect(defaultCtx1).toBeDefined();
        expect(defaultCtx2).toBe(defaultCtx1);

        expect(custom1a).toBeDefined();
        expect(custom1b).toBe(custom1a);
        expect(custom1c).toBe(custom1a);
        expect(custom1a).not.toBe(defaultCtx1);

        expect(custom2a).toBeDefined();
        expect(custom2b).toBe(custom2a);
        expect(custom2a).not.toBe(custom1a);
        expect(custom2a).not.toBe(defaultCtx1);

        // One default context + two custom client contexts = 3 contexts for 7 HTTPS connections.
        expect(recorded.createdCount).toBe(3);
      }),
  );
});
