import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { LaneServer } from "./laneServers.ts";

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
  server: LaneServer,
  reply: (request: FixtureRequest) => FixtureReply,
): Effect.Effect<void, never, Scope.Scope> =>
  server.serve((socket) => {
    let raw = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      raw += chunk;
      const request = parse(raw);
      if (request !== undefined) {
        socket.end(answer(reply(request)));
      }
    });
  });
