/**
 * The Worker side of the outbound runner: `outboundTransportFor(purpose)`
 * sends each of the four transport methods to the host object with its
 * purpose. The errors come back as the tagged errors of the transport, so
 * the monitoring code sees no difference.
 */
import { describe, expect, it } from "@effect/vitest";
import { OutboundTransport } from "@isagentready/outbound-transport";
import {
  BodyTooLarge,
  DnsResolutionFailed,
  PrivateAddress,
  TransportError,
} from "@isagentready/outbound-transport/errors";
import { ipv4 } from "@isagentready/outbound-transport/ip-address";
import {
  decodeWireCall,
  encodeWireOutcome,
  type WireCall,
  type WireOutcome,
  WireUnavailable,
} from "@isagentready/outbound-transport/wire";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type { OutboundPurpose } from "../src/outbound/purposes.ts";
import { withOutbound } from "../src/monitoring/runtime.ts";
import {
  OutboundGateway,
  outboundRequestLayer,
  outboundTransportFor,
} from "../src/outbound/transport.ts";

type Sent = { readonly purpose: OutboundPurpose; readonly call: WireCall | undefined };

/** A host double. It records each call and answers with `answer`. */
const hostDouble = (
  sent: Ref.Ref<ReadonlyArray<Sent>>,
  answer: (call: WireCall | undefined) => WireOutcome | null,
): Layer.Layer<OutboundGateway> =>
  Layer.succeed(OutboundGateway, {
    call: (purpose, json) =>
      Effect.gen(function* () {
        const call = yield* decodeWireCall(json);
        yield* Ref.update(sent, (list) => [...list, { purpose, call }]);
        const outcome = answer(call);
        return outcome === null
          ? yield* new WireUnavailable({ reason: "host down" })
          : yield* encodeWireOutcome(outcome);
      }),
    stats: Effect.succeed({ starts: [], failedStarts: [], calls: [] }),
  });

const transportOf = (purpose: OutboundPurpose, gateway: Layer.Layer<OutboundGateway>) =>
  Effect.service(OutboundTransport).pipe(
    Effect.provide(outboundTransportFor(purpose).pipe(Layer.provide(gateway))),
  );

describe("outboundTransportFor", () => {
  it.effect("routes each monitoring purpose through the request gateway", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      const gateway = hostDouble(sent, (call) =>
        call?._tag === "Request"
          ? { _tag: "Response", status: 204, headers: {}, body: "", finalUrl: call.url }
          : null,
      );
      const purposes = [
        ["webhook_delivery", "POST"],
        ["channel_check", "POST"],
        ["ownership_file", "GET"],
        ["callback_check", "POST"],
        ["mcp_event_delivery", "POST"],
      ] as const;
      for (const [purpose, method] of purposes) {
        const outcome = yield* withOutbound(
          purpose,
          Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
            transport.request("https://owner.example/", method),
          ),
        ).pipe(Effect.provide(outboundRequestLayer(gateway)));
        expect(outcome).toMatchObject({ status: 204 });
      }
      expect(Arr.map(yield* Ref.get(sent), (entry) => entry.purpose)).toEqual(
        Arr.map(purposes, ([purpose]) => purpose),
      );
    }),
  );

  it.effect("sends each of the four methods to the host with the purpose", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      const gateway = hostDouble(sent, (call) => {
        switch (call?._tag) {
          case "Request":
            return { _tag: "Response", status: 204, headers: {}, body: "", finalUrl: call.url };
          case "ValidateUrl":
            return { _tag: "Valid" };
          case "ResolveDestination":
            return { _tag: "Destination", host: "hooks.example", port: 443, address: "192.0.2.7" };
          case "TcpReachable":
            return { _tag: "Reachable", reachable: true };
          default:
            return null;
        }
      });
      const transport = yield* transportOf("channel_check", gateway);
      const response = yield* transport.request("https://hooks.example/a", "POST", {
        body: "{}",
        headers: [["content-type", "application/json"]],
      });
      expect(response.status).toBe(204);
      yield* transport.validateUrl("https://hooks.example/a");
      expect(yield* transport.resolvePublicDestination("https://hooks.example/a")).toEqual({
        host: "hooks.example",
        port: 443,
        address: ipv4(192, 0, 2, 7),
      });
      expect(yield* transport.tcpReachable("https://hooks.example/a")).toBe(true);
      const list = yield* Ref.get(sent);
      expect(Arr.map(list, (entry) => [entry.purpose, entry.call?._tag])).toEqual([
        ["channel_check", "Request"],
        ["channel_check", "ValidateUrl"],
        ["channel_check", "ResolveDestination"],
        ["channel_check", "TcpReachable"],
      ]);
    }),
  );

  it.effect("gives each purpose its own layer", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      const gateway = hostDouble(sent, () => ({ _tag: "Valid" }));
      yield* Effect.flatMap(transportOf("ownership_file", gateway), (transport) =>
        Effect.ignore(transport.request("https://owner.example/", "GET")),
      );
      yield* Effect.flatMap(transportOf("mcp_event_delivery", gateway), (transport) =>
        Effect.ignore(transport.request("https://hooks.example/", "POST")),
      );
      expect(Arr.map(yield* Ref.get(sent), (entry) => entry.purpose)).toEqual([
        "ownership_file",
        "mcp_event_delivery",
      ]);
    }),
  );

  it.effect("gives back the tagged errors of the transport", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      const failures: ReadonlyArray<WireOutcome> = [
        { _tag: "RequestFailed", error: new PrivateAddress() },
        { _tag: "RequestFailed", error: new BodyTooLarge({ limit: 65_536 }) },
        { _tag: "RequestFailed", error: new TransportError({ reason: "rate_limited" }) },
      ];
      for (const failure of failures) {
        const gateway = hostDouble(sent, () => failure);
        const transport = yield* transportOf("webhook_delivery", gateway);
        const error = yield* Effect.flip(transport.request("https://hooks.example/", "POST"));
        expect(failure._tag === "RequestFailed" ? error : undefined).toEqual(
          failure._tag === "RequestFailed" ? failure.error : null,
        );
        expect(error._tag).toBe(failure._tag === "RequestFailed" ? failure.error._tag : "");
      }
      const refusedCheck = hostDouble(sent, () => ({
        _tag: "DestinationFailed",
        error: new PrivateAddress(),
      }));
      const checker = yield* transportOf("channel_check", refusedCheck);
      expect(yield* Effect.flip(checker.validateUrl("https://10.0.0.1/"))).toBeInstanceOf(
        PrivateAddress,
      );
    }),
  );

  it.effect("gives a retryable failure when the host does not answer", () =>
    Effect.gen(function* () {
      const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
      const gateway = hostDouble(sent, () => null);
      const transport = yield* transportOf("webhook_delivery", gateway);
      expect(yield* Effect.flip(transport.request("https://hooks.example/", "POST"))).toEqual(
        new TransportError({ reason: "unavailable" }),
      );
      expect(yield* Effect.flip(transport.validateUrl("https://hooks.example/"))).toEqual(
        new DnsResolutionFailed(),
      );
      expect(yield* transport.tcpReachable("https://hooks.example/")).toBe(false);
    }),
  );
});
