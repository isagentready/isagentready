/**
 * The program of the outbound runner: it runs one call of the transport wire
 * on the pinned transport. The fixture relay exists only with the fixture
 * switch, also when the start gate URL is set.
 */
import { describe, expect, it } from "@effect/vitest";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { encodeWireCall, WireOutcome } from "@isagentready/outbound-transport/wire";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { serveOutbound } from "../src/outbound/serve.ts";
import { pinnedTransport, transportMode } from "../src/transport/pinnedTransport.ts";
import { type Received, relayServer } from "./support/relayServer.ts";

const relayCall = encodeWireCall({
  _tag: "Request",
  url: "https://hook-1.relay.fixture.test/hook",
  method: "POST",
  options: { body: "e30=", maxRedirects: 0, totalTimeoutMillis: 5_000 },
});

/** Runs the relay call on the program of the settings and decodes the outcome. */
const callWith = (settings: { readonly fixtures: string; readonly gate: string }) =>
  Effect.gen(function* () {
    const transport = pinnedTransport(transportMode(settings));
    const service = yield* Effect.service(OutboundTransport).pipe(Effect.provide(transport.layer));
    const json = yield* serveOutbound(service, transport.trustedAddresses)(yield* relayCall);
    return yield* Schema.decodeUnknownEffect(WireOutcome)(json);
  });

describe("the outbound runner", () => {
  it("has a relay only with the fixture switch", () => {
    const gate = "http://host.docker.internal:4100/";
    expect(transportMode({ fixtures: "", gate })).toEqual({ _tag: "Production" });
    expect(transportMode({ fixtures: "0", gate })).toEqual({ _tag: "Production" });
    expect(transportMode({ fixtures: "1", gate: "" })).toEqual({ _tag: "Fixtures", relay: null });
    expect(transportMode({ fixtures: "1", gate })).toEqual({ _tag: "Fixtures", relay: gate });
    expect(pinnedTransport(transportMode({ fixtures: "", gate })).trustedAddresses).toEqual([]);
  });

  it.live("sends a relay host to the test server in fixture mode", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const received: Array<Received> = [];
        const gate = yield* relayServer(received);
        const outcome = yield* callWith({ fixtures: "1", gate });
        expect(outcome._tag).toBe("Response");
        expect(Arr.map(received, (request) => request.path)).toEqual([
          "/relay/hook-1.relay.fixture.test/hook",
        ]);
      }),
    ),
  );

  it.live("never reaches the test server without the fixture switch", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const received: Array<Received> = [];
        const gate = yield* relayServer(received);
        const outcome = yield* callWith({ fixtures: "", gate });
        expect(outcome._tag).toBe("RequestFailed");
        expect(received).toEqual([]);
      }),
    ),
  );

  it.effect("answers a value that is not a call with undefined", () =>
    Effect.gen(function* () {
      const transport = pinnedTransport({ _tag: "Fixtures", relay: null });
      const service = yield* Effect.service(OutboundTransport).pipe(
        Effect.provide(transport.layer),
      );
      expect(yield* serveOutbound(service, [])({ _tag: "Shell", command: "id" })).toBeUndefined();
    }),
  );
});
