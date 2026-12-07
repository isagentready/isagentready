/**
 * The relay of the fixture mode: a relay host reaches the test server with
 * the request, the answer comes back unchanged, and the transport policy
 * still applies (a redirect is not followed when the caller allows none).
 */
import { describe, expect, it } from "@effect/vitest";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { TooManyRedirects } from "@isagentready/outbound-transport/errors";
import * as Effect from "effect/Effect";
import { loopback } from "../src/fixtures/fixtureSites.ts";
import { pinnedTransport } from "../src/transport/pinnedTransport.ts";
import { type Received, relayServer } from "./support/relayServer.ts";

const transportOf = (relay: string) => {
  const layers = pinnedTransport({ _tag: "Fixtures", relay });
  return { layers, trusted: { trustedAddresses: layers.trustedAddresses } };
};

describe("the fixture relay", () => {
  it.live("sends a relay host to the test server with the method, the headers and the body", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const received: Array<Received> = [];
        const base = yield* relayServer(received);
        const { layers, trusted } = transportOf(base);
        const transport = yield* Effect.service(OutboundTransport).pipe(
          Effect.provide(layers.layer),
        );
        const proof = yield* transport.request(
          "https://owner-1.relay.fixture.test/.well-known/isagentready-verification.txt",
          "GET",
          { ...trusted, maxRedirects: 0, totalTimeoutMillis: 5_000 },
        );
        expect(proof.status).toBe(200);
        expect(new TextDecoder().decode(proof.body)).toBe("proof-value");
        yield* transport.request("https://hook-1.relay.fixture.test/hook", "POST", {
          ...trusted,
          body: '{"event":"regression"}',
          headers: [["x-isagentready-signature", "sha256=abc"]],
          maxRedirects: 0,
          totalTimeoutMillis: 5_000,
        });
        expect(received).toEqual([
          {
            method: "GET",
            path: "/relay/owner-1.relay.fixture.test/.well-known/isagentready-verification.txt",
            body: "",
            signature: undefined,
          },
          {
            method: "POST",
            path: "/relay/hook-1.relay.fixture.test/hook",
            body: '{"event":"regression"}',
            signature: "sha256=abc",
          },
        ]);
      }),
    ),
  );

  it.live("keeps a redirect of the test server an answer, so the policy decides", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const base = yield* relayServer([]);
        const { layers, trusted } = transportOf(base);
        const transport = yield* Effect.service(OutboundTransport).pipe(
          Effect.provide(layers.layer),
        );
        const error = yield* Effect.flip(
          transport.request("https://owner-2.relay.fixture.test/redirect", "GET", {
            ...trusted,
            maxRedirects: 0,
            totalTimeoutMillis: 5_000,
          }),
        );
        expect(error).toEqual(new TooManyRedirects());
        expect(trusted.trustedAddresses).toEqual([loopback]);
      }),
    ),
  );
});
