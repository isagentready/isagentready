/** A page of `loadThroughNode` in Chromium: Node sends the requests, and the page acts as before. */
import { createServer, type Server } from "node:net";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { chromium } from "playwright";
import { loadThroughNode } from "../nodeNetwork.ts";

const reply = (status: string, headers: string, body: string): string =>
  `HTTP/1.1 ${status}\r\n${headers}content-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`;

/** The answer to a request line, for example `GET /page HTTP/1.1`. */
const answer = (requestLine: string): string => {
  const [method, path = ""] = Str.split(requestLine, " ");
  switch (path) {
    case "/old":
      return reply("302 Found", "location: /new\r\n", "");
    case "/broken":
      return reply("503 Service Unavailable", "", "broken");
    default:
      return reply("200 OK", "content-type: text/html\r\n", `<h1>${method} ${path}</h1>`);
  }
};

const listen = Effect.callback<Server>((resume) => {
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.once("data", (chunk) => socket.end(answer(Str.split(chunk.toString(), "\r\n")[0])));
  });
  server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
});

/** A server on a free port of this machine, and a tab of Chromium. */
const setup = Effect.gen(function* () {
  const server = yield* Effect.acquireRelease(listen, (opened) =>
    Effect.sync(() => {
      opened.close();
    }),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  const browser = yield* Effect.acquireRelease(
    Effect.promise(() => chromium.launch()),
    (opened) => Effect.promise(() => opened.close()),
  );
  const page = yield* Effect.promise(() => browser.newPage());
  yield* loadThroughNode(page);
  return { page, origin: `http://127.0.0.1:${port}` };
});

describe("loadThroughNode", () => {
  it.live(
    "loads a page while Chromium has no network",
    () =>
      Effect.gen(function* () {
        const { page, origin } = yield* setup;
        yield* Effect.promise(() => page.context().setOffline(true));
        yield* Effect.promise(() => page.goto(`${origin}/page`));
        expect(yield* Effect.promise(() => page.textContent("h1"))).toBe("GET /page");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "keeps a redirect, an error status and a later route",
    () =>
      Effect.gen(function* () {
        const { page, origin } = yield* setup;
        yield* Effect.promise(() => page.goto(`${origin}/old`));
        expect(page.url()).toBe(`${origin}/new`);
        const broken = yield* Effect.promise(() => page.goto(`${origin}/broken`));
        expect(broken?.status()).toBe(503);

        const seen: Array<string> = [];
        yield* Effect.promise(() =>
          page.route("**/*", (route) => {
            seen.push(new URL(route.request().url()).pathname);
            return route.fallback();
          }),
        );
        yield* Effect.promise(() => page.goto(`${origin}/later`));
        expect(seen).toContain("/later");
        expect(yield* Effect.promise(() => page.textContent("h1"))).toBe("GET /later");
      }).pipe(Effect.scoped),
    60_000,
  );
});
