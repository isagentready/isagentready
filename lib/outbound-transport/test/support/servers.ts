/**
 * Local TCP and TLS fixture servers on 127.0.0.1. Each connection runs a
 * handler Effect with the raw socket, as the `start_server` helper of the
 * Elixir tests does. Nothing leaves the machine.
 */
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Str from "effect/String";
import { createServer, type Server, type Socket } from "node:net";
import { createServer as createTlsServer, type TLSSocket } from "node:tls";

interface Fixture<A> {
  readonly port: number;
  /** The result of the handler of the first connection. */
  readonly first: Effect.Effect<A>;
  /** The number of accepted connections. */
  readonly connections: () => number;
  /** The SNI server names that TLS clients sent. */
  readonly serverNames: ReadonlyArray<string | false>;
}

interface Certificate {
  readonly key: string;
  readonly cert: string;
}

const listen = <A>(
  server: Server,
  handled: Deferred.Deferred<A>,
  counter: { count: number },
  serverNames: Array<string | false>,
): Effect.Effect<Fixture<A>, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<number>((resume) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        resume(Effect.succeed(typeof address === "object" && address !== null ? address.port : 0));
      });
    }),
    () => Effect.sync(() => server.close()),
  ).pipe(
    Effect.map((port) => ({
      port,
      first: Deferred.await(handled),
      connections: () => counter.count,
      serverNames,
    })),
  );

/**
 * Runs `handler` for each connection of the server that `create` makes, and
 * closes each socket after its handler. `onConnection` sees each socket first.
 */
const serve = <A, S extends Socket>(
  create: (connection: (socket: S) => void) => Server,
  handler: (socket: S) => Effect.Effect<A>,
  onConnection: (socket: S) => void,
  serverNames: Array<string | false>,
): Effect.Effect<Fixture<A>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const handled = yield* Deferred.make<A>();
    const run = Effect.runForkWith(yield* Effect.context<never>());
    const counter = { count: 0 };
    const sockets: Array<S> = [];
    const server = create((socket) => {
      counter.count += 1;
      sockets.push(socket);
      onConnection(socket);
      socket.on("error", () => undefined);
      run(
        handler(socket).pipe(
          Effect.tap((result) => Deferred.succeed(handled, result)),
          Effect.ensuring(Effect.sync(() => socket.destroy())),
        ),
      );
    });
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => Arr.forEach(sockets, (socket) => socket.destroy())),
    );
    return yield* listen(server, handled, counter, serverNames);
  });

/** A TCP server. `handler` runs for each connection; the server closes the socket after it. */
export const tcpServer = <A>(
  handler: (socket: Socket) => Effect.Effect<A>,
): Effect.Effect<Fixture<A>, never, Scope.Scope> =>
  serve(
    (connection) => createServer(connection),
    handler,
    () => undefined,
    [],
  );

/** A TLS server with `certificate`. It records the SNI name of each connection. */
export const tlsServer = <A>(
  certificate: Certificate,
  handler: (socket: TLSSocket) => Effect.Effect<A>,
): Effect.Effect<Fixture<A>, never, Scope.Scope> => {
  const serverNames: Array<string | false> = [];
  return serve(
    (connection) => {
      const server = createTlsServer({ key: certificate.key, cert: certificate.cert }, connection);
      server.on("tlsClientError", () => undefined);
      return server;
    },
    handler,
    (socket) => serverNames.push(socket.servername ?? false),
    serverNames,
  );
};

/** Reads until the end of the request headers. */
export const readRequest = (socket: Socket): Effect.Effect<string> =>
  Effect.callback<string>((resume) => {
    let received = "";
    const onData = (chunk: Buffer): void => {
      received += chunk.toString("latin1");
      if (Str.includes(received, "\r\n\r\n")) {
        socket.removeListener("data", onData);
        resume(Effect.succeed(received));
      }
    };
    socket.on("data", onData);
    return Effect.sync(() => socket.removeListener("data", onData));
  });

export const write = (socket: Socket, data: string): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    if (socket.destroyed) {
      resume(Effect.succeed(false));
      return;
    }
    socket.write(Buffer.from(data, "latin1"), (cause) =>
      resume(Effect.succeed(cause === null || cause === undefined)),
    );
  });

/** `closed` when the client closes the connection within `millis`, else `open`. */
export const waitForClose = (socket: Socket, millis: number): Effect.Effect<"closed" | "open"> =>
  Effect.callback<"closed" | "open">((resume) => {
    if (socket.destroyed || socket.readableEnded) {
      resume(Effect.succeed("closed"));
      return;
    }
    const onClose = (): void => resume(Effect.succeed("closed"));
    socket.once("end", onClose);
    socket.once("close", onClose);
    socket.resume();
    return Effect.sync(() => {
      socket.removeListener("end", onClose);
      socket.removeListener("close", onClose);
    });
  }).pipe(
    Effect.timeoutOrElse({ duration: millis, orElse: () => Effect.succeed("open" as const) }),
  );

/** `closed` when the socket closes within `millis` without a read from the server, else `open`. */
export const waitForReset = (socket: Socket, millis: number): Effect.Effect<"closed" | "open"> =>
  Effect.callback<"closed" | "open">((resume) => {
    socket.pause();
    const onClose = (): void => resume(Effect.succeed("closed"));
    socket.once("close", onClose);
    return Effect.sync(() => socket.removeListener("close", onClose));
  }).pipe(
    Effect.timeoutOrElse({ duration: millis, orElse: () => Effect.succeed("open" as const) }),
  );

/** A self-signed certificate for `host` and 127.0.0.1, made with the openssl command. Test only. */
export const selfSignedCertificate = (host: string): Promise<Certificate> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const directory = yield* fs.makeTempDirectoryScoped();
        const key = path.join(directory, "key.pem");
        const cert = path.join(directory, "cert.pem");
        yield* spawner.string(
          ChildProcess.make("openssl", [
            "req",
            "-x509",
            "-newkey",
            "ec",
            "-pkeyopt",
            "ec_paramgen_curve:prime256v1",
            "-nodes",
            "-keyout",
            key,
            "-out",
            cert,
            "-days",
            "1",
            "-subj",
            `/CN=${host}`,
            "-addext",
            `subjectAltName=DNS:${host},IP:127.0.0.1`,
          ]),
        );
        return { key: yield* fs.readFileString(key), cert: yield* fs.readFileString(cert) };
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );
