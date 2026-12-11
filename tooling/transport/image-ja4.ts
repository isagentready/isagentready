/**
 * The JA4 fingerprint of the Node client in the scan runner image. It runs
 * inside the image, with the Node and the OpenSSL of the image:
 *
 *     tooling/transport/check-image-ja4.sh [image]
 *
 * The unit test `lib/outbound-transport/test/ja4.test.ts` runs on the Node
 * of CI. This check runs on the Node of production. It prints the Node
 * version and the JA4 value, and fails when the value is not `scannerJa4`.
 * See `docs/development/scanner-identity.md`.
 *
 * The client connects to a local TCP server that keeps the ClientHello and
 * closes the connection. Nothing leaves the machine.
 */
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import { createServer, type Socket } from "node:net";
import { makeNodeHttpClient } from "../../lib/outbound-transport/src/node/NodeHttpClient.ts";
import { scannerJa4 } from "../../lib/outbound-transport/src/TlsProfile.ts";
import { ja4, parseClientHello } from "../../lib/outbound-transport/test/support/ja4.ts";

const report = (record: Uint8Array): Effect.Effect<void> =>
  Effect.gen(function* () {
    const hello = parseClientHello(record);
    const value = hello === undefined ? "no ClientHello" : yield* ja4(hello);
    const verdict = value === scannerJa4 ? "matches scannerJa4" : `differs from ${scannerJa4}`;
    process.stdout.write(`${process.version} ${value} (${verdict})\n`);
    process.exitCode = value === scannerJa4 ? 0 : 1;
  }).pipe(Effect.provide(Digest.layerWebCrypto));

const keepClientHello = (socket: Socket): void => {
  let received = Buffer.alloc(0);
  socket.on("data", (chunk: Buffer) => {
    received = Buffer.concat([received, chunk]);
    if (received.length < 5 || received.length < 5 + received.readUInt16BE(3)) return;
    void Effect.runPromise(
      report(Uint8Array.from(received.subarray(0, 5 + received.readUInt16BE(3)))),
    );
    socket.destroy();
    server.close();
  });
};

const server = createServer(keepClientHello);

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  void Effect.runPromise(
    Effect.ignore(
      makeNodeHttpClient().open({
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
      }),
    ),
  );
});
