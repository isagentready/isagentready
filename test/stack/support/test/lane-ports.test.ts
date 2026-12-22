/** The local servers of the stack lane: no other process can take a published port. */
import { expect, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { createServer } from "node:net";
import { startFakeMonitoring } from "../fakeMonitoring.ts";
import { startFakeStripe } from "../fakeStripe.ts";
import { startGate } from "../gate.ts";

/** The port of a server URL that the lane publishes to the stack. */
const publishedPort = (name: string): Effect.Effect<number> =>
  Effect.map(Effect.orDie(Config.String(name)), (url) => Number(new URL(url).port));

/** What another process gets when it binds `port` on `address`: the port, or an error code. */
const takePort = (address: string, port: number): Effect.Effect<string> =>
  Effect.callback((resume) => {
    const other = createServer();
    other.once("error", (error) =>
      resume(Effect.succeed("code" in error ? String(error.code) : error.message)),
    );
    other.listen(port, address, () => other.close(() => resume(Effect.succeed("taken"))));
  });

/** The status of `GET path` on a local port, or `failed` without an answer. */
const statusOf = (port: number, path: string): Effect.Effect<number | "failed"> =>
  HttpClient.get(`http://127.0.0.1:${port}${path}`).pipe(
    Effect.map((response) => response.status),
    Effect.orElseSucceed(() => "failed" as const),
    Effect.provide(FetchHttpClient.layer),
  );

const servers = [
  {
    name: "SCAN_RUNNER_STARTUP_GATE",
    address: "0.0.0.0",
    path: "/",
    status: 200,
    start: Effect.asVoid(startGate),
  },
  {
    name: "SITE_AUDIT_STRIPE_API_BASE",
    address: "127.0.0.1",
    path: "/v1/checkout/sessions",
    status: 200,
    start: Effect.asVoid(startFakeStripe),
  },
  {
    name: "MONITORING_TEST_HTTP_BASE",
    address: "127.0.0.1",
    path: "/dns.google/resolve?name=example.test",
    status: 200,
    start: Effect.asVoid(startFakeMonitoring),
  },
];

for (const { name, address, path, status, start } of servers) {
  it.live(`${name}: the port is never free, and the server answers on it`, () =>
    Effect.gen(function* () {
      const port = yield* publishedPort(name);
      expect(yield* takePort(address, port)).toBe("EADDRINUSE");
      expect(yield* statusOf(port, path)).toBe("failed");

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* start;
          expect(yield* statusOf(port, path)).toBe(status);
        }),
      );
      // The port stays reserved after the server stops, until the test process ends.
      expect(yield* takePort(address, port)).toBe("EADDRINUSE");
    }),
  );
}
