/**
 * The trust set of the scan runner image. It runs inside the image, with
 * the Node of the image and the certificate stores of the image:
 *
 *     tooling/transport/check-image-trust.sh [image] [public host]
 *
 * The check passes when the trust set of the Node transport
 * (`trustedCertificates` of `NodeHttpClient.ts`) accepts a public site and
 * refuses a self-signed certificate. It prints the size of each store.
 */
import { connect, createServer, getCACertificates, type Server } from "node:tls";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { trustedCertificates } from "../../lib/outbound-transport/src/node/NodeHttpClient.ts";

const trusted = trustedCertificates(getCACertificates("system"), getCACertificates("bundled"));

/** `trusted`, or the message of the TLS error. */
const handshake = (host: string, port: number, servername: string): Effect.Effect<string> =>
  Effect.callback<string>((resume) => {
    const socket = connect({ host, port, servername, ca: [...trusted] }, () => {
      socket.end();
      resume(Effect.succeed("trusted"));
    });
    socket.once("error", (error) => resume(Effect.succeed(error.message)));
  });

const directory = process.argv[2] ?? "/work";
const publicHost = process.argv[3] ?? "www.cloudflare.com";

/** Starts `server` on a free port of 127.0.0.1 and gives the port. */
const listen = (server: Server): Effect.Effect<number> =>
  Effect.callback<number>((resume) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resume(Effect.succeed(typeof address === "object" && address !== null ? address.port : 0));
    });
  });

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const server = createServer(
    {
      key: yield* fs.readFileString(`${directory}/key.pem`),
      cert: yield* fs.readFileString(`${directory}/cert.pem`),
    },
    (socket) => socket.end(),
  );
  const port = yield* listen(server);
  const publicSite = yield* handshake(publicHost, 443, publicHost);
  const selfSigned = yield* handshake("127.0.0.1", port, "localhost");
  server.close();
  const passed = publicSite === "trusted" && selfSigned !== "trusted";
  yield* Effect.log(
    `node ${process.version}; system store ${getCACertificates("system").length}; ` +
      `bundled store ${getCACertificates("bundled").length}; trust set ${trusted.length}; ` +
      `${publicHost}: ${publicSite}; self-signed: ${selfSigned}; ${passed ? "pass" : "FAIL"}`,
  );
  process.exitCode = passed ? 0 : 1;
});

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)));
