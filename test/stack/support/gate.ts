/**
 * The start gate of the stack lane: a small HTTP server on the host. The
 * scan runner container asks it before it serves (see
 * `apps/scan-runner/src/fixtures/startupGate.ts`). A closed gate makes each
 * new container act as a container that is not ready yet.
 *
 * The gate also answers the fixture relay of the outbound runner
 * (`apps/scan-runner/src/fixtures/relay.ts`). A request to
 * `<name>.relay.fixture.test` arrives at `/relay/<host><path>`. The gate
 * records it and answers:
 * - the proof file with the text of `setProof`;
 * - a verification request with a `challenge` with the same challenge;
 * - each other request with `200` and the text `ok`.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Str from "effect/String";
import type * as Scope from "effect/Scope";
import { createServer, type Server, type Socket } from "node:net";

/** One request that reached the gate through the fixture relay. */
interface RelayedRequest {
  readonly method: string;
  /** The path after `/relay/`: the relay host and the path of the request. */
  readonly target: string;
  /** The request headers, in lower case. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

interface StartGate {
  readonly port: number;
  readonly setQuotaTime: (millis: number) => Effect.Effect<void>;
  readonly open: Effect.Effect<void>;
  readonly close: Effect.Effect<void>;
  /**
   * The questions that reached the gate on `path`. A container program asks
   * the gate at its first `ready` call, so a rise shows that a container of
   * that runner started. The tool runner asks on `/tool-runner`.
   */
  readonly asked: (path: string) => Effect.Effect<number>;
  /** The requests of the fixture relay, in the order of arrival. */
  readonly relayed: Effect.Effect<ReadonlyArray<RelayedRequest>>;
  /** Sets the text of the proof file on each relay host. */
  readonly setProof: (text: string) => Effect.Effect<void>;
}

/**
 * The port of the gate. `test/stack/vite.config.ts` takes a free port for
 * each run and gives the container the URL `http://host.docker.internal:<port>/`
 * before the deploy.
 */
const gatePort = Config.Int("STACK_GATE_PORT");

const answer = (
  state: string,
  contentType = "text/plain",
  extraHeaders: ReadonlyArray<string> = [],
): string => {
  const extra = extraHeaders.length === 0 ? "" : `${Arr.join(extraHeaders, "\r\n")}\r\n`;
  return `HTTP/1.1 200 OK\r\ncontent-type: ${contentType}\r\n${extra}content-length: ${new TextEncoder().encode(state).length}\r\nconnection: close\r\n\r\n${state}`;
};

interface CrawlerSourceFixture {
  readonly body: string;
  readonly contentType: string;
  readonly etag: string;
}

const crawlerSourcePayload = (prefix: string): string =>
  `{"creationTime":"2026-08-13T00:00:00Z","prefixes":[{"ipv4Prefix":"${prefix}"}]}`;

const crawlerSourceFixtures: Readonly<Record<string, CrawlerSourceFixture>> = {
  "developers.google.com/crawling/ipranges/common-crawlers.json": {
    body: crawlerSourcePayload("34.100.182.96/28"),
    contentType: "application/json",
    etag: '"google-common-v1"',
  },
  "www.bing.com/toolbox/bingbot.json": {
    body: crawlerSourcePayload("40.77.167.0/24"),
    contentType: "application/json",
    etag: '"bingbot-v1"',
  },
  "openai.com/searchbot.json": {
    body: crawlerSourcePayload("20.15.240.64/28"),
    contentType: "application/json",
    etag: '"oai-searchbot-v1"',
  },
  "openai.com/gptbot.json": {
    body: crawlerSourcePayload("20.15.240.80/28"),
    contentType: "application/json",
    etag: '"gptbot-v1"',
  },
  "openai.com/chatgpt-user.json": {
    body: crawlerSourcePayload("20.15.240.96/28"),
    contentType: "application/octet-stream",
    etag: '"chatgpt-user-v1"',
  },
};

const RELAY_PREFIX = "/relay/";
const PROOF_PATH = "/.well-known/isagentready-verification.txt";
const challengePattern = /"challenge":"([^"]*)"/;

const requestPattern = /^(\S+) (\S+) [^\r\n]*\r\n([\s\S]*?)\r\n\r\n([\s\S]*)$/;
const headerPattern = /^([^:]+):[ \t]*(.*)$/;

/** One complete relay request, or `undefined` while its head or body is incomplete. */
const parseRelayed = (text: string): RelayedRequest | undefined => {
  const match = requestPattern.exec(text);
  if (match === null) {
    return undefined;
  }
  const [, method = "GET", path = "/", head = "", body = ""] = match;
  const headers = Record.fromEntries(
    Arr.flatMap(Str.split(head, "\r\n"), (line) => {
      const header = headerPattern.exec(line);
      return header === null
        ? []
        : [[Str.toLowerCase(header[1] ?? ""), Str.trim(header[2] ?? "")] as const];
    }),
  );
  const length = Number(headers["content-length"] ?? "0");
  return new TextEncoder().encode(body).length < length
    ? undefined
    : { method, target: Str.replace(RELAY_PREFIX, "")(path), headers, body };
};

/** The answer of the gate to a relay request. */
const relayAnswer = (request: RelayedRequest, proof: string): string => {
  if (Str.endsWith(PROOF_PATH)(request.target)) {
    return answer(proof);
  }
  const crawlerSource = crawlerSourceFixtures[request.target];
  if (crawlerSource !== undefined) {
    return answer(crawlerSource.body, crawlerSource.contentType, [`etag: ${crawlerSource.etag}`]);
  }
  const challenge = challengePattern.exec(request.body)?.[1];
  return challenge === undefined
    ? answer("ok")
    : answer(`{"challenge":"${challenge}"}`, "application/json");
};

/** Starts the gate on all addresses, so a container reaches it through `host.docker.internal`. */
export const startGate: Effect.Effect<StartGate, never, Scope.Scope> = Effect.gen(function* () {
  const port = yield* Effect.orDie(gatePort);
  const status = { value: "open", proof: "", quotaTime: yield* Clock.currentTimeMillis };
  const relayed: Array<RelayedRequest> = [];
  const asked = new Map<string, number>();
  const sockets = new Set<Socket>();
  yield* Effect.acquireRelease(
    Effect.callback<Server>((resume) => {
      const created = createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => socket.destroy());
        let text = "";
        socket.on("data", (chunk: Uint8Array) => {
          text += new TextDecoder().decode(chunk);
          const path = Str.split(text, " ")[1] ?? "/";
          if (!Str.startsWith(RELAY_PREFIX)(path)) {
            asked.set(path, (asked.get(path) ?? 0) + 1);
            socket.end(answer(path === "/quota-time" ? String(status.quotaTime) : status.value));
            return;
          }
          const request = parseRelayed(text);
          if (request !== undefined) {
            relayed.push(request);
            socket.end(relayAnswer(request, status.proof));
          }
        });
      });
      // A port that another process took meanwhile fails the run at once.
      created.once("error", (error) => resume(Effect.die(error)));
      created.listen(port, "0.0.0.0", () => resume(Effect.succeed(created)));
    }),
    (created) =>
      Effect.callback<void>((resume) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        created.close(() => resume(Effect.void));
      }),
  );
  return {
    port,
    setQuotaTime: (millis) =>
      Effect.sync(() => {
        status.quotaTime = millis;
      }),
    open: Effect.sync(() => {
      status.value = "open";
    }),
    close: Effect.sync(() => {
      status.value = "closed";
    }),
    asked: (path) => Effect.sync(() => asked.get(path) ?? 0),
    relayed: Effect.sync(() => [...relayed]),
    setProof: (text) =>
      Effect.sync(() => {
        status.proof = text;
      }),
  };
});
