/**
 * A relay test server on a free port of the test machine. It records each
 * request and answers by path: a path that ends in `/redirect` gets a 302 to
 * another host, every other path gets 200 with the text `proof-value`.
 */
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type * as Scope from "effect/Scope";
import { createServer, type Server, type Socket } from "node:net";

export interface Received {
  readonly method: string;
  readonly path: string;
  readonly body: string;
  readonly signature: string | undefined;
}

const requestPattern = /^(\S+) (\S+) [^\r\n]*\r\n([\s\S]*?)\r\n\r\n([\s\S]*)$/;

/** One parsed HTTP/1.1 request: the head and the body of its `content-length`. */
const parseRequest = (text: string): Received | undefined => {
  const match = requestPattern.exec(text);
  if (match === null) {
    return undefined;
  }
  const [, method = "GET", path = "/", head = "", body = ""] = match;
  const header = (name: string): string | undefined =>
    new RegExp(`^${name}:[ \t]*([^\r\n]*)`, "im").exec(head)?.[1];
  const length = Number(header("content-length") ?? "0");
  return body.length < length
    ? undefined
    : { method, path, body, signature: header("x-isagentready-signature") };
};

/** A relay server on a free port. It records each request and answers by path. */
export const relayServer = (received: Array<Received>): Effect.Effect<string, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.callback<Server>((resume) => {
      const server = createServer((socket: Socket) => {
        let text = "";
        socket.on("error", () => socket.destroy());
        socket.on("data", (chunk: Uint8Array) => {
          text += new TextDecoder().decode(chunk);
          const request = parseRequest(text);
          if (request === undefined) {
            return;
          }
          received.push(request);
          socket.end(
            Str.endsWith("/redirect")(request.path)
              ? "HTTP/1.1 302 Found\r\nlocation: https://elsewhere.example/\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
              : "HTTP/1.1 200 OK\r\ncontent-type: text/plain\r\ncontent-length: 11\r\nconnection: close\r\n\r\nproof-value",
          );
        });
      });
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
      }),
  ).pipe(
    Effect.map((server) => {
      const address = server.address();
      return `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}/`;
    }),
  );
