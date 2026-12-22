/**
 * The local servers of one test process: the start gate, the fake Stripe API and the fake
 * monitoring providers. Each server binds port 0, so the system picks a free port. The server
 * keeps this port until the process ends, so no other process can take it.
 *
 * This is a Vitest setup file (`../lane.ts`). It runs before the test file imports
 * `alchemy.run.ts`, because the runner modules read `SCAN_RUNNER_STARTUP_GATE` at import
 * (`apps/scan-runner/src/containerSettings.ts`).
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { createServer, type Socket } from "node:net";
import { vi } from "vite-plus/test";

type SocketHandler = (socket: Socket) => void;

export interface LaneServer {
  readonly port: number;
  /** Handles each new connection until the scope closes. */
  readonly serve: (handler: SocketHandler) => Effect.Effect<void, never, Scope.Scope>;
}

/** A server that no test started closes each connection without an answer. */
const refuse: SocketHandler = (socket) => {
  socket.destroy();
};

const listen = (address: string): Effect.Effect<LaneServer> =>
  Effect.callback((resume) => {
    const state = { handler: refuse };
    const sockets = new Set<Socket>();
    const serve = (handler: SocketHandler): Effect.Effect<void, never, Scope.Scope> =>
      Effect.acquireRelease(
        Effect.sync(() => {
          state.handler = handler;
        }),
        () =>
          Effect.sync(() => {
            state.handler = refuse;
            Arr.forEach([...sockets], refuse);
          }),
      );
    const server = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => socket.destroy());
      state.handler(socket);
    });
    server.once("error", (error) => resume(Effect.die(error)));
    server.listen(0, address, () => {
      // The open port does not keep the test process alive.
      server.unref();
      const bound = server.address();
      resume(
        typeof bound === "object" && bound !== null
          ? Effect.succeed({ port: bound.port, serve })
          : Effect.die(new Error("the server has no port")),
      );
    });
  });

export const laneServers = await Effect.runPromise(
  Effect.all({
    // On all addresses, so a container reaches the gate through `host.docker.internal`.
    gate: listen("0.0.0.0"),
    stripe: listen("127.0.0.1"),
    monitoring: listen("127.0.0.1"),
  }),
);

vi.stubEnv("SCAN_RUNNER_STARTUP_GATE", `http://host.docker.internal:${laneServers.gate.port}/`);
vi.stubEnv("SITE_AUDIT_STRIPE_API_BASE", `http://127.0.0.1:${laneServers.stripe.port}`);
vi.stubEnv("MONITORING_TEST_HTTP_BASE", `http://127.0.0.1:${laneServers.monitoring.port}`);
