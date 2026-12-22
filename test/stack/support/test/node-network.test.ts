/** A page of `loadThroughNode` in Chromium: Node sends the requests, and the page acts as before. */
import { createServer, type Server } from "node:net";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { chromium } from "playwright";
import { vi } from "vite-plus/test";
import { loadThroughNode } from "../nodeNetwork.ts";
import { pageProblems } from "../pageProblems.ts";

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

/** Adds each request line to `seen`. `/drop` closes the connection, and `/hold` gets no answer. */
const listen = (seen: Array<string>): Effect.Effect<Server> =>
  Effect.callback<Server>((resume) => {
    const server = createServer((socket) => {
      socket.on("error", () => socket.destroy());
      socket.once("data", (chunk) => {
        const line = Str.split(chunk.toString(), "\r\n")[0];
        seen.push(line);
        if (Str.includes(line, "/drop")) {
          socket.destroy();
        } else if (!Str.includes(line, "/hold")) {
          socket.end(answer(line));
        }
      });
    });
    server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
  });

/** A server on a free port of this machine, and a tab of Chromium. */
const setup = Effect.gen(function* () {
  const requests: Array<string> = [];
  const server = yield* Effect.acquireRelease(listen(requests), (opened) =>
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
  return { page, requests, origin: `http://127.0.0.1:${port}` };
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
        // Only Node can send the requests from here.
        yield* Effect.promise(() => page.context().setOffline(true));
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

  it.live(
    "gives the page an error when the server closes the connection",
    () =>
      Effect.gen(function* () {
        const { page, origin } = yield* setup;
        const result = yield* Effect.promise(() =>
          page.goto(`${origin}/drop`, { timeout: 10_000 }).then(
            () => "loaded",
            (error: unknown) => String(error),
          ),
        );
        expect(result).toContain("net::ERR_FAILED");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "lets `pageProblems` record a 5xx answer and a request without an answer",
    () =>
      Effect.gen(function* () {
        const { page, origin } = yield* setup;
        const problems = pageProblems(page);
        yield* Effect.promise(() => page.goto(`${origin}/broken`));
        yield* Effect.promise(() => page.goto(`${origin}/drop`).catch(() => null));
        expect(problems).toEqual([`503 ${origin}/broken`, `failed ${origin}/drop`]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "sends a request one time when the test ends before the answer",
    () =>
      Effect.gen(function* () {
        const requests = yield* Effect.gen(function* () {
          const opened = yield* setup;
          yield* Effect.promise(() => opened.page.goto(`${opened.origin}/page`));
          yield* Effect.promise(() =>
            opened.page.evaluate(() => {
              document.createElement("img").src = "/hold";
            }),
          );
          yield* Effect.promise(() =>
            vi.waitFor(() => expect(opened.requests).toContain("GET /hold HTTP/1.1")),
          );
          return opened.requests;
        }).pipe(Effect.scoped);
        expect(Arr.filter(requests, (line) => Str.includes(line, "/hold"))).toHaveLength(1);
      }),
    60_000,
  );

  it.live(
    "lets a test close its page",
    () =>
      Effect.gen(function* () {
        const { page, origin } = yield* setup;
        yield* Effect.promise(() => page.goto(`${origin}/page`));
        yield* Effect.promise(() => page.close());
      }).pipe(Effect.scoped),
    60_000,
  );
});
