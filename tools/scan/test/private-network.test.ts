/** `pnpm scan --allow-private-network` against HTTP servers on the loopback addresses. */
import { createServer } from "node:net";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ipv4, ipv6 } from "@isagentready/outbound-transport/ip-address";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { nodeScanCommand } from "../src/command.ts";
import { privateNetwork } from "../src/privateNetwork.ts";

/** One request: its path and its `host` header. */
interface Received {
  readonly path: string;
  readonly host: string;
}

/** The answer of a request: the status line, the headers and the body. */
type Answer = (request: Received) => string;

const html = `<!DOCTYPE html><html lang="en"><head><title>Preview</title></head><body><main><h1>Preview</h1><p>${Str.repeat("A local preview of the site. ", 30)}</p></main></body></html>`;

const response = (status: string, body: string, header = "content-type: text/html"): string =>
  `HTTP/1.1 ${status}\r\n${header}\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`;

/** An HTTP server on `host` with a free port. It closes with the scope. */
const serve = (host: string, answer: Answer) =>
  Effect.acquireRelease(
    Effect.callback<{ readonly port: number; readonly close: () => void }>((resume) => {
      const server = createServer((socket) => {
        let text = "";
        socket.on("error", () => socket.destroy());
        socket.on("data", (chunk: Uint8Array) => {
          text += new TextDecoder().decode(chunk);
          if (Str.includes("\r\n\r\n")(text)) {
            socket.end(
              answer({
                path: /^\S+ (\S+)/.exec(text)?.[1] ?? "",
                host: /^host: (.*)\r$/im.exec(text)?.[1] ?? "",
              }),
            );
          }
        });
      });
      server.on("error", (error) => resume(Effect.die(error)));
      server.listen(0, host, () => {
        const address = server.address();
        resume(
          Effect.succeed({
            port: typeof address === "object" && address !== null ? address.port : 0,
            close: () => {
              server.close();
            },
          }),
        );
      });
    }),
    ({ close }) => Effect.sync(close),
  );

const page =
  (hosts: Array<string>): Answer =>
  ({ host, path }) => {
    hosts.push(host);
    return path === "/docs"
      ? response("200 OK", html)
      : response("404 Not Found", "<h1>Not found</h1>");
  };

const services = Layer.merge(NodeServices.layer, TestConsole.layer);

const run = Command.runWith(nodeScanCommand, { version: "1.0.0" });
const text = (lines: ReadonlyArray<unknown>): string => Arr.join(Arr.map(lines, String), "\n");

describe("pnpm scan --allow-private-network", () => {
  it.live.each([
    { listen: "127.0.0.1", host: "127.0.0.1", address: "127.0.0.1" },
    { listen: "127.0.0.1", host: "localhost", address: "127.0.0.1" },
    { listen: "::1", host: "[::1]", address: "::1" },
  ])(
    "scans http://$host and warns on the error output",
    ({ address, host, listen }) =>
      Effect.gen(function* () {
        const hosts: Array<string> = [];
        const { port } = yield* serve(listen, page(hosts));
        const url = `http://${host}:${port}/docs`;
        yield* run([url, "--page", "--allow-private-network"]);
        expect(text(yield* TestConsole.logLines)).toMatch(/^Page score: \d+\n/);
        const warning = text(yield* TestConsole.errorLines);
        expect(warning).toMatch(/^Warning: --allow-private-network is set\./);
        expect(warning).toContain(`each port of ${address}.`);
        expect(Arr.dedupe(hosts)).toStrictEqual([`${host}:${port}`]);
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  );

  it.live.each([
    { path: "/missing", minimum: "0", first: "Page score: not_measurable (access_error)" },
    { path: "/docs", minimum: "100", first: "Page score: " },
  ])(
    "prints the result of $path, then fails for --min-page-score $minimum",
    ({ first, minimum, path }) =>
      Effect.gen(function* () {
        const { port } = yield* serve("127.0.0.1", page([]));
        const failure = yield* run([
          `http://127.0.0.1:${port}${path}`,
          "--page",
          "--allow-private-network",
          "--min-page-score",
          minimum,
        ]).pipe(Effect.flip);
        expect(failure).toMatchObject({
          _tag: "@isagentready/scan-tool/ScanCommandError",
          message: expect.stringMatching(
            /^(?:The scan has no page score|Page score \d+ is below the minimum 100)\.$/,
          ),
        });
        expect(Str.startsWith(first)(text(yield* TestConsole.logLines))).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(services)),
    60_000,
  );

  it.live("refuses the same URL without the flag, and sends no request", () =>
    Effect.gen(function* () {
      const hosts: Array<string> = [];
      const { port } = yield* serve("127.0.0.1", page(hosts));
      for (const host of ["127.0.0.1", "localhost"]) {
        expect(yield* run([`http://${host}:${port}/docs`]).pipe(Effect.flip)).toMatchObject({
          message: "Cannot scan local or private addresses",
        });
      }
      expect(hosts).toStrictEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("refuses a redirect to another private address", () =>
    Effect.gen(function* () {
      const hosts: Array<string> = [];
      const other = yield* serve("::1", page(hosts));
      const { port } = yield* serve("127.0.0.1", () =>
        response("302 Found", "", `location: http://[::1]:${other.port}/docs`),
      );
      yield* run([`http://127.0.0.1:${port}/docs`, "--page", "--json", "--allow-private-network"]);
      // The log of the refused fetch goes to the error output: only the JSON is in the output.
      const lines = yield* TestConsole.logLines;
      expect(lines).toHaveLength(1);
      expect(text(lines)).toContain(
        '"outcome":{"status":"not_measurable","reason":"access_error"}',
      );
      expect(text(yield* TestConsole.errorLines)).toContain("Page fetch failed");
      expect(hosts).toStrictEqual([]);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe("privateNetwork", () => {
  it.live("trusts the address of the host that accepts a connection, and no other address", () =>
    Effect.gen(function* () {
      const four = yield* serve("127.0.0.1", page([]));
      expect((yield* privateNetwork(`http://localhost:${four.port}/`)).trustedAddresses).toEqual([
        ipv4(127, 0, 0, 1),
      ]);
      const six = yield* serve("::1", page([]));
      expect((yield* privateNetwork(`http://[::1]:${six.port}/`)).trustedAddresses).toEqual([
        ipv6(0, 0, 0, 0, 0, 0, 0, 1),
      ]);
    }).pipe(Effect.scoped),
  );

  it.live("trusts nothing for a malformed URL or an unknown host", () =>
    Effect.gen(function* () {
      // The system refuses a label of more than 63 characters without a DNS query.
      const unknown = `http://${Str.repeat("a", 64)}.invalid/`;
      for (const url of ["not a url", "http://", "ftp://127.0.0.1/", unknown]) {
        expect((yield* privateNetwork(url)).trustedAddresses, url).toEqual([]);
      }
    }),
  );
});
