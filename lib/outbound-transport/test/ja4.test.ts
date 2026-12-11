/**
 * The JA4 fingerprint of the scanner. The client connects to a local TCP
 * server that keeps the first TLS record, the ClientHello. The test
 * computes its JA4 value and compares it with `scannerJa4`, the value on
 * the public scanner identity page.
 *
 * When this test fails, the fingerprint of the scanner changed. Follow
 * `docs/development/scanner-identity.md`: announce the change on the
 * identity page before the deploy, and update `scannerJa4`.
 */
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Socket } from "node:net";
import tls from "node:tls";
import { HttpClient, type RequestSpec } from "../src/HttpClient.ts";
import { makeNodeHttpClient } from "../src/node/NodeHttpClient.ts";
import { scannerJa4 } from "../src/TlsProfile.ts";
import { loadFixture } from "./support/fixtures.ts";
import { ja4, parseClientHello } from "./support/ja4.ts";
import { selfSignedCertificate, tcpServer } from "./support/servers.ts";

const ClientHellos = Schema.Struct({
  source: Schema.String,
  cases: Schema.Array(
    Schema.Struct({ name: Schema.String, ja4: Schema.String, record: Schema.String }),
  ),
});

const clientHellos = await loadFixture("client-hellos.json", ClientHellos);
const certificate = await selfSignedCertificate("ja4.test");

/** Reads the first TLS record of the connection. */
const readRecord = (socket: Socket): Effect.Effect<Uint8Array> =>
  Effect.callback<Uint8Array>((resume) => {
    let received = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      received = Buffer.concat([received, chunk]);
      if (received.length < 5) return;
      const length = 5 + received.readUInt16BE(3);
      if (received.length < length) return;
      socket.removeListener("data", onData);
      resume(Effect.succeed(Uint8Array.from(received.subarray(0, length))));
    };
    socket.on("data", onData);
    return Effect.sync(() => socket.removeListener("data", onData));
  });

const spec = (port: number): RequestSpec => ({
  scheme: "https",
  address: "127.0.0.1",
  family: "inet",
  port,
  hostname: "ja4.test",
  connectTimeoutMillis: 1_000,
  method: "GET",
  path: "/",
  headers: [],
  body: null,
  exchange: { request: 0, attempt: 0 },
});

/** The JA4 value of the ClientHello that `client` sends. */
const measure = (
  client: HttpClient["Service"],
): Effect.Effect<string | undefined, never, Digest.Digest> =>
  Effect.scoped(
    Effect.gen(function* () {
      const server = yield* tcpServer(readRecord);
      // The server closes the connection after the ClientHello, so the open fails.
      yield* Effect.ignore(client.open(spec(server.port)));
      const hello = parseClientHello(yield* server.first);
      return hello === undefined ? undefined : yield* ja4(hello);
    }),
  );

const runtimeDefaults = {
  ciphers: tls.DEFAULT_CIPHERS,
  ecdhCurve: tls.DEFAULT_ECDH_CURVE,
};

afterEach(() => {
  tls.DEFAULT_CIPHERS = runtimeDefaults.ciphers;
  tls.DEFAULT_ECDH_CURVE = runtimeDefaults.ecdhCurve;
});

describe("JA4 of a ClientHello", () => {
  it.effect.each(clientHellos.cases)(
    "gives the tshark value for $name",
    ({ record, ja4: expected }) =>
      Effect.gen(function* () {
        const hello = parseClientHello(Uint8Array.from(Buffer.from(record, "hex")));
        expect(hello === undefined ? undefined : yield* ja4(hello)).toBe(expected);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
  );

  it("refuses bytes that are not a ClientHello", () => {
    expect(parseClientHello(Uint8Array.from([0x17, 0x03, 0x03, 0x00, 0x00]))).toBeUndefined();
  });
});

describe("JA4 of the scanner", () => {
  const withDigest = Effect.provide(Digest.layerWebCrypto);

  it.live("is the documented value for the default trust store", () =>
    Effect.map(measure(makeNodeHttpClient()), (value) => expect(value).toBe(scannerJa4)).pipe(
      withDigest,
    ),
  );

  it.live("is the documented value for a custom trust store", () =>
    Effect.map(
      measure(makeNodeHttpClient({ certificateAuthorities: [certificate.cert] })),
      (value) => expect(value).toBe(scannerJa4),
    ).pipe(withDigest),
  );

  it.live("stays the same when the runtime changes its TLS defaults", () =>
    Effect.gen(function* () {
      // A runtime update can change these defaults. The client pins its own values.
      tls.DEFAULT_CIPHERS = "ECDHE-RSA-AES128-GCM-SHA256:TLS_AES_128_GCM_SHA256";
      tls.DEFAULT_ECDH_CURVE = "P-256";
      const value = yield* measure(
        makeNodeHttpClient({ certificateAuthorities: [certificate.cert] }),
      );
      expect(value).toBe(scannerJa4);
    }).pipe(withDigest),
  );
});
