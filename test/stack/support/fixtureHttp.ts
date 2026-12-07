import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { createServer, type Server, type Socket } from "node:net";

interface FixtureRequest {
  readonly path: string;
  readonly method: string;
  readonly authorization: string | undefined;
  readonly idempotencyKey: string | undefined;
  readonly body: string;
}
interface FixtureReply {
  readonly status: number;
  readonly body: string;
}

const header = (head: string, name: string): string | undefined =>
  new RegExp(`^${name}:[ \\t]*(.*?)\\r?$`, "im").exec(head)?.[1];

/** A group of the first match of a pattern, or an empty string. */
const groupOf = (pattern: RegExp, text: string, group: number): string =>
  pattern.exec(text)?.[group] ?? "";

/** The request line, the headers and the body of one complete request, or `undefined`. */
const parse = (raw: string): FixtureRequest | undefined => {
  const parts = /^([\s\S]*?)\r\n\r\n([\s\S]*)$/.exec(raw);
  if (parts === null) {
    return undefined;
  }
  const head = parts[1] ?? "";
  const body = parts[2] ?? "";
  if (Buffer.byteLength(body) < Number(header(head, "content-length") ?? "0")) {
    return undefined;
  }
  return {
    path: groupOf(/^[A-Z]+ (\S+)/, head, 1),
    authorization: header(head, "authorization"),
    idempotencyKey: header(head, "idempotency-key"),
    method: groupOf(/^[A-Z]+/, head, 0),
    body,
  };
};

const answer = ({ body, status }: FixtureReply): string =>
  `HTTP/1.1 ${status} Response\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\nconnection: close\r\n\r\n${body}`;

/** Serves the local providers that receive one request per connection. */
export const serveFixture = (
  port: number,
  reply: (request: FixtureRequest) => FixtureReply,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const sockets = new Set<Socket>();
    yield* Effect.acquireRelease(
      Effect.callback<Server>((resume) => {
        const server = createServer((socket) => {
          sockets.add(socket);
          let raw = "";
          socket.on("close", () => sockets.delete(socket));
          socket.on("error", () => socket.destroy());
          socket.setEncoding("utf8");
          socket.on("data", (chunk: string) => {
            raw += chunk;
            const request = parse(raw);
            if (request !== undefined) {
              socket.end(answer(reply(request)));
            }
          });
        });
        server.once("error", (error) => resume(Effect.die(error)));
        server.listen(port, "127.0.0.1", () => resume(Effect.succeed(server)));
      }),
      // Open sockets end first, so the close does not wait for a client.
      (server) =>
        Effect.andThen(
          Effect.sync(() => Arr.forEach([...sockets], (socket) => socket.destroy())),
          Effect.callback<void>((resume) => {
            server.close(() => resume(Effect.void));
          }),
        ),
    );
  });
