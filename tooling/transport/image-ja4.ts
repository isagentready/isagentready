/**
 * The JA4 fingerprint of the Node client in the scan runner image. It runs
 * inside the image, with the Node and the OpenSSL of the image:
 *
 *     tooling/transport/check-image-ja4.sh [image]
 *
 * The unit test `lib/outbound-transport/test/ja4.test.ts` runs on the Node
 * of CI. This check runs on the Node of production. It prints the Node
 * version, the JA4 value and the offered groups. It fails when one of them
 * differs from `TlsProfile.ts`.
 * See `docs/development/scanner-identity.md`.
 *
 * The client connects to a local TCP server that keeps the ClientHello and
 * closes the connection. Nothing leaves the machine.
 */
import * as Arr from "effect/Array";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { createServer, type Socket } from "node:net";
import type { HttpClientError } from "../../lib/outbound-transport/src/HttpClient.ts";
import { makeNodeHttpClient } from "../../lib/outbound-transport/src/node/NodeHttpClient.ts";
import {
  keyShareGroupIds,
  offeredGroupIds,
  scannerJa4,
} from "../../lib/outbound-transport/src/TlsProfile.ts";
import { ja4, parseClientHello } from "../../lib/outbound-transport/test/support/ja4.ts";

const hex = (ids: ReadonlyArray<number>): string =>
  Arr.join(
    Arr.map(ids, (id) => Str.padStart(id.toString(16), 4, "0")),
    ",",
  );

/** The lines of the report: the measured values, then one line for each value that differs. */
const reportLines = (offer: {
  readonly ja4: string;
  readonly groups: string;
  readonly keyShares: string;
}): ReadonlyArray<string> => {
  const checks = [
    ["ja4", offer.ja4, scannerJa4],
    ["groups", offer.groups, hex(offeredGroupIds)],
    ["key shares", offer.keyShares, hex(keyShareGroupIds)],
  ] as const;
  const differs = Arr.filter(checks, ([, actual, expected]) => actual !== expected);
  return [
    `${process.version} ${offer.ja4}; groups ${offer.groups}; key shares ${offer.keyShares}`,
    ...Arr.map(
      differs,
      ([name, actual, expected]) => `${name} differs: ${actual}, expected ${expected}`,
    ),
    differs.length === 0 ? "pass" : "FAIL",
  ];
};

/** Prints the report. The exit status is 1 when a value differs or the record is no ClientHello. */
const report = (record: Uint8Array): Effect.Effect<void> =>
  Effect.gen(function* () {
    const hello = parseClientHello(record);
    const lines =
      hello === undefined
        ? [`${process.version} no ClientHello`, "FAIL"]
        : reportLines({
            ja4: yield* ja4(hello),
            groups: hex(hello.supportedGroups),
            keyShares: hex(hello.keyShareGroups),
          });
    process.stdout.write(`${Arr.join(lines, "\n")}\n`);
    process.exitCode = lines.at(-1) === "pass" ? 0 : 1;
  }).pipe(Effect.provide(Digest.layerWebCrypto));

/** True after the server received the first TLS record. */
let received = false;

const keepClientHello = (socket: Socket): void => {
  let bytes = Buffer.alloc(0);
  socket.on("data", (chunk: Buffer) => {
    bytes = Buffer.concat([bytes, chunk]);
    if (bytes.length < 5 || bytes.length < 5 + bytes.readUInt16BE(3)) return;
    received = true;
    void Effect.runPromise(report(Uint8Array.from(bytes.subarray(0, 5 + bytes.readUInt16BE(3)))));
    socket.destroy();
    server.close();
  });
};

const server = createServer(keepClientHello);

/**
 * The server closes the connection after the ClientHello, so the open
 * always fails. When it fails before the server has the ClientHello, the
 * check fails with the error of the client.
 */
const fail = (error: HttpClientError): Effect.Effect<void> =>
  Effect.sync(() => {
    if (received) return;
    process.stdout.write(
      `${process.version} no ClientHello: ${error.stage} ${error.reason._tag} ${"name" in error.reason ? error.reason.name : error.reason.detail}\n`,
    );
    process.exitCode = 1;
    server.close();
  });

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  void Effect.runPromise(
    makeNodeHttpClient()
      .open({
        scheme: "https",
        address: "127.0.0.1",
        family: "inet",
        port,
        hostname: "probe.test",
        connectTimeoutMillis: 1_000,
        method: "GET",
        path: "/",
        headers: [],
        body: null,
        exchange: { request: 0, attempt: 0 },
      })
      .pipe(Effect.matchEffect({ onFailure: fail, onSuccess: () => Effect.void })),
  );
});
