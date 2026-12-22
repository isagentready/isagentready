/** The local servers of the stack lane: no other process can take a published port. */
import { expect, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { createServer } from "node:net";

/** The port of a server URL that the lane publishes to the stack. */
const publishedPort = (name: string): Effect.Effect<number> =>
  Effect.map(Effect.orDie(Config.String(name)), (url) => Number(new URL(url).port));

// The stack reads the URLs at import. So the test reads them before it imports a fixture, and
// the imports are dynamic: an import of a fixture also loads the servers.
const ports = await Effect.runPromise(
  Effect.all({
    gate: publishedPort("SCAN_RUNNER_STARTUP_GATE"),
    stripe: publishedPort("SITE_AUDIT_STRIPE_API_BASE"),
    monitoring: publishedPort("MONITORING_TEST_HTTP_BASE"),
  }),
);
const { startGate } = await import("../gate.ts");
const { startFakeStripe } = await import("../fakeStripe.ts");
const { startFakeMonitoring } = await import("../fakeMonitoring.ts");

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
    name: "start gate",
    port: ports.gate,
    address: "0.0.0.0",
    path: "/",
    start: Effect.asVoid(startGate),
  },
  {
    name: "fake Stripe API",
    port: ports.stripe,
    address: "127.0.0.1",
    path: "/v1/checkout/sessions",
    start: Effect.asVoid(startFakeStripe),
  },
  {
    name: "fake monitoring providers",
    port: ports.monitoring,
    address: "127.0.0.1",
    path: "/dns.google/resolve?name=example.test",
    start: Effect.asVoid(startFakeMonitoring),
  },
];

for (const { name, port, address, path, start } of servers) {
  it.live(`${name}: the published port is never free, and the server answers on it`, () =>
    Effect.gen(function* () {
      expect(yield* takePort(address, port)).toBe("EADDRINUSE");
      expect(yield* statusOf(port, path)).toBe("failed");

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* start;
          expect(yield* statusOf(port, path)).toBe(200);
        }),
      );
      // The port stays reserved after the server stops, until the test process ends.
      expect(yield* takePort(address, port)).toBe("EADDRINUSE");
    }),
  );
}
