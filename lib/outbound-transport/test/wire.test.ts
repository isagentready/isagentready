/**
 * The wire between a Worker and the container that runs the pinned
 * transport: each response and each failure crosses it unchanged, and no
 * option that the container must decide crosses it.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  BodyTooLarge,
  DnsResolutionFailed,
  PrivateAddress,
  RedirectPolicyFailed,
  TransportError,
} from "../src/Errors.ts";
import { ipv4, ipv6 } from "../src/IpAddress.ts";
import {
  OutboundTransport,
  type OutboundTransportShape,
  type TransportOptions,
} from "../src/OutboundTransport.ts";
import {
  decodeWireCall,
  encodeWireOutcome,
  serveWireCall,
  wireTransportLayer,
  WireUnavailable,
  type WireSender,
} from "../src/Wire.ts";

type Seen = { readonly url: string; readonly options: TransportOptions | undefined };

/** A container transport that records each call and answers from `answer`. */
const containerTransport = (
  seen: Ref.Ref<ReadonlyArray<Seen>>,
  answer: OutboundTransportShape["request"],
): Layer.Layer<OutboundTransport> =>
  Layer.succeed(OutboundTransport, {
    request: (url, method, options) =>
      Effect.andThen(
        Ref.update(seen, (list) => [...list, { url, options }]),
        answer(url, method, options),
      ),
    validateUrl: (url) =>
      Str.includes("private")(url) ? Effect.fail(new PrivateAddress()) : Effect.void,
    resolvePublicDestination: (url) =>
      Str.includes("private")(url)
        ? Effect.fail(new PrivateAddress())
        : Effect.succeed({
            host: new URL(url).hostname,
            port: Number(new URL(url).port || "443"),
            address: ipv6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1),
          }),
    tcpReachable: (url) => Effect.succeed(!Str.includes("closed")(url)),
  });

const Json = Schema.fromJsonString(Schema.Unknown);

/** A value through JSON text and back, as an RPC sends it. */
const roundTrip = (value: unknown): Effect.Effect<unknown> =>
  Schema.encodeEffect(Json)(value).pipe(Effect.flatMap(Schema.decodeEffect(Json)), Effect.orDie);

/** A sender that runs the container side in process, through the JSON form. */
const inProcess =
  (container: Layer.Layer<OutboundTransport>): WireSender =>
  (json) =>
    Effect.gen(function* () {
      const call = yield* decodeWireCall(yield* roundTrip(json));
      if (call === undefined) {
        return yield* new WireUnavailable({ reason: "bad call" });
      }
      const outcome = yield* serveWireCall(call, { trustedAddresses: [ipv4(127, 0, 0, 1)] }).pipe(
        Effect.provide(container),
      );
      return yield* roundTrip(yield* encodeWireOutcome(outcome));
    });

describe("the transport wire", () => {
  it.effect("keeps the bytes of the request and the response", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const bytes = Uint8Array.from([0, 1, 2, 254, 255]);
      const container = containerTransport(seen, (url, _method, options) =>
        Effect.succeed({
          status: 201,
          headers: { "content-type": "application/octet-stream" },
          body: options?.body instanceof Uint8Array ? options.body : bytes,
          finalUrl: url,
        }),
      );
      const response = yield* Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
        transport.request("https://hook.example/a", "POST", {
          body: bytes,
          headers: [["x-test", "1"]],
          maxRedirects: 0,
        }),
      ).pipe(Effect.provide(wireTransportLayer(inProcess(container))));
      expect(response.status).toBe(201);
      expect([...response.body]).toEqual([...bytes]);
      const [call] = yield* Ref.get(seen);
      expect(call?.options?.headers).toEqual([["x-test", "1"]]);
      expect(call?.options?.maxRedirects).toBe(0);
    }),
  );

  it.effect("keeps the tag and the fields of a failure", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const failures = [
        new PrivateAddress(),
        new TransportError({ reason: "timeout" }),
        new BodyTooLarge({ limit: 16 }),
      ];
      for (const failure of failures) {
        const container = containerTransport(seen, () => Effect.fail(failure));
        const error = yield* Effect.flip(
          Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
            transport.request("https://hook.example/", "GET"),
          ).pipe(Effect.provide(wireTransportLayer(inProcess(container)))),
        );
        expect(error).toEqual(failure);
      }
    }),
  );

  it.effect("takes the trusted addresses from the container, never from the caller", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, (url) =>
        Effect.succeed({ status: 200, headers: {}, body: new Uint8Array(), finalUrl: url }),
      );
      yield* Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
        transport.request("https://hook.example/", "GET", {
          trustedAddresses: [ipv4(10, 0, 0, 1)],
        }),
      ).pipe(Effect.provide(wireTransportLayer(inProcess(container))));
      const [call] = yield* Ref.get(seen);
      expect(call?.options?.trustedAddresses).toEqual([ipv4(127, 0, 0, 1)]);
    }),
  );

  it.effect("refuses a redirect validator, which cannot cross the wire", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, () => Effect.die("must not run"));
      const error = yield* Effect.flip(
        Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
          transport.request("https://hook.example/", "GET", { redirectValidator: () => undefined }),
        ).pipe(Effect.provide(wireTransportLayer(inProcess(container)))),
      );
      expect(error).toEqual(new RedirectPolicyFailed());
      expect(yield* Ref.get(seen)).toEqual([]);
    }),
  );

  it.effect("gives a retryable failure when the container does not answer", () =>
    Effect.gen(function* () {
      const down: WireSender = () => Effect.fail(new WireUnavailable({ reason: "no instance" }));
      const garbage: WireSender = () => Effect.succeed({ _tag: "Response", status: "x" });
      for (const send of [down, garbage]) {
        const error = yield* Effect.flip(
          Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
            transport.request("https://hook.example/", "GET"),
          ).pipe(Effect.provide(wireTransportLayer(send))),
        );
        expect(error).toEqual(new TransportError({ reason: "unavailable" }));
      }
    }),
  );

  it.effect("runs the guard before the call, and a refusal sends nothing", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, () => Effect.die("must not run"));
      const refuse = () => Effect.fail(new TransportError({ reason: "rate_limited" }));
      const error = yield* Effect.flip(
        Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
          transport.request("https://hook.example/", "GET"),
        ).pipe(Effect.provide(wireTransportLayer(inProcess(container), refuse))),
      );
      expect(error).toEqual(new TransportError({ reason: "rate_limited" }));
      expect(yield* Ref.get(seen)).toEqual([]);
    }),
  );

  it.effect("checks a URL in the container", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, () => Effect.die("must not run"));
      const layer = wireTransportLayer(inProcess(container));
      const transport = yield* Effect.service(OutboundTransport).pipe(Effect.provide(layer));
      yield* transport.validateUrl("https://public.example/");
      expect(yield* Effect.flip(transport.validateUrl("https://private.example/"))).toEqual(
        new PrivateAddress(),
      );
    }),
  );

  it.effect("resolves a destination in the container, with its pinned address", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, () => Effect.die("must not run"));
      const layer = wireTransportLayer(inProcess(container));
      const transport = yield* Effect.service(OutboundTransport).pipe(Effect.provide(layer));
      expect(yield* transport.resolvePublicDestination("https://public.example:8443/")).toEqual({
        host: "public.example",
        port: 8443,
        address: ipv6(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1),
      });
      expect(
        yield* Effect.flip(transport.resolvePublicDestination("https://private.example/")),
      ).toEqual(new PrivateAddress());
    }),
  );

  it.effect("checks TCP reachability in the container", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, () => Effect.die("must not run"));
      const layer = wireTransportLayer(inProcess(container));
      const transport = yield* Effect.service(OutboundTransport).pipe(Effect.provide(layer));
      expect(yield* transport.tcpReachable("https://open.example/")).toBe(true);
      expect(yield* transport.tcpReachable("https://closed.example/")).toBe(false);
      const down: WireSender = () => Effect.fail(new WireUnavailable({ reason: "no instance" }));
      const offline = yield* Effect.service(OutboundTransport).pipe(
        Effect.provide(wireTransportLayer(down)),
      );
      expect(yield* offline.tcpReachable("https://open.example/")).toBe(false);
      expect(yield* Effect.flip(offline.resolvePublicDestination("https://open.example/"))).toEqual(
        new DnsResolutionFailed(),
      );
    }),
  );

  it.effect("refuses a call whose body is not base64, and sends nothing", () =>
    Effect.gen(function* () {
      const seen = yield* Ref.make<ReadonlyArray<Seen>>([]);
      const container = containerTransport(seen, () => Effect.die("must not run"));
      const call = yield* decodeWireCall({
        _tag: "Request",
        url: "https://hook.example/",
        method: "POST",
        options: { body: "%%%" },
      });
      expect(call).toBeDefined();
      const outcome =
        call === undefined
          ? undefined
          : yield* serveWireCall(call, {}).pipe(Effect.provide(container));
      expect(outcome).toEqual({
        _tag: "RequestFailed",
        error: new TransportError({ reason: "invalid_call" }),
      });
      expect(yield* Ref.get(seen)).toEqual([]);
    }),
  );
});
