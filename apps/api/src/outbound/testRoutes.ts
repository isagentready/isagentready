/**
 * The test routes of the outbound runner, for the stack lane only. Each
 * route runs the monitoring code of one purpose on `outboundTransportFor`,
 * so the lane sends a real request of each purpose through the host object
 * and the container. The Worker adds the routes only with
 * `OUTBOUND_TEST_HOOKS=1` in a test stage (`ALCHEMY_TEST_STAGE`).
 */
import type { MonitoringChannelRow } from "@isagentready/db/Rows";
import { sendEvent, verifyCallback } from "@isagentready/monitoring/McpWebhook";
import { PROOF_REQUEST_OPTIONS, proofUrl } from "@isagentready/monitoring/Ownership";
import { sendSignedWebhook } from "@isagentready/monitoring/Webhook";
import { CRAWLER_SOURCE_REQUEST_OPTIONS } from "@isagentready/outcomes/sources";
import { OutboundTransport, type TransportResponse } from "@isagentready/outbound-transport";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readParams } from "../http/frame/body.ts";
import { isOutboundPurpose, type OutboundPurpose } from "./purposes.ts";
import { OutboundGateway, outboundTransportFor } from "./transport.ts";

const TestCall = Schema.Struct({ url: Schema.String });

/** A test key. The lane checks only that the request arrives, not the signature. */
const testKey = { id: "lane", secret: new Uint8Array(32).fill(7) };

const channelOf = (target: string): MonitoringChannelRow => ({
  id: "00000000-0000-4000-8000-00000000c0de",
  monitored_site_id: "00000000-0000-4000-8000-0000000051fe",
  request_id: "lane",
  kind: "webhook",
  target,
  status: "pending",
  secret_version: 1,
  access_managed: false,
  verified_at: null,
  inserted_at: 0,
  updated_at: 0,
  target_key: target,
});

/** The result of a test call: the answer status, or the tag or reason of a failure. */
interface TestResult {
  readonly status: number | null;
  readonly failure: string | null;
}

const fromResponse = (response: Option.Option<TransportResponse>): TestResult =>
  Option.match(response, {
    onNone: () => ({ status: null, failure: "transport" }),
    onSome: (answer) => ({ status: answer.status, failure: null }),
  });

const failed = (failure: string): TestResult => ({ status: null, failure });

/** Runs the monitoring code of one purpose against `url`. */
const runPurpose = (
  purpose: OutboundPurpose,
  url: string,
): Effect.Effect<TestResult, never, OutboundTransport> => {
  const event = { eventId: "lane-event", kind: "regression", payload: { domain: "lane" } };
  switch (purpose) {
    case "webhook_delivery":
      return Effect.map(sendSignedWebhook(testKey, channelOf(url), event), fromResponse);
    case "channel_check":
      return Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
        transport.validateUrl(url).pipe(
          Effect.flatMap(() =>
            sendSignedWebhook(testKey, channelOf(url), { ...event, kind: "verification" }),
          ),
          Effect.map(fromResponse),
          Effect.catch((error) => Effect.succeed(failed(error._tag))),
        ),
      );
    case "ownership_file":
      return Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
        transport.request(proofUrl(new URL(url).host), "GET", PROOF_REQUEST_OPTIONS),
      ).pipe(
        Effect.map((answer): TestResult => ({ status: answer.status, failure: null })),
        Effect.catch((error) => Effect.succeed(failed(error._tag))),
      );
    case "callback_check":
      return verifyCallback({ url, subscriptionId: "lane-subscription", key: testKey.secret }).pipe(
        Effect.as<TestResult>({ status: 200, failure: null }),
        Effect.catch((error) => Effect.succeed(failed(error.reason))),
        Effect.provide(SecureRandom.layerWebCrypto),
      );
    case "mcp_event_delivery":
      return sendEvent({
        url,
        subscriptionId: "lane-subscription",
        event: { eventId: "lane-event", type: "regression" },
        keys: [testKey.secret],
      }).pipe(
        Effect.map((answer): TestResult => ({ status: answer.status, failure: null })),
        Effect.catch((failure) => Effect.succeed(failed(failure.kind))),
      );
    case "crawler_sources":
      return Effect.flatMap(Effect.service(OutboundTransport), (transport) =>
        transport.request(url, "GET", CRAWLER_SOURCE_REQUEST_OPTIONS),
      ).pipe(
        Effect.map((answer): TestResult => ({ status: answer.status, failure: null })),
        Effect.catch((error) => Effect.succeed(failed(error._tag))),
      );
    default: {
      const unknownPurpose: never = purpose;
      return unknownPurpose;
    }
  }
};

/** The test routes. Each handler takes the gateway from the services of the request. */
export const outboundTestRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/internal/test/outbound/:purpose",
    Effect.gen(function* () {
      const purpose = (yield* HttpRouter.params)["purpose"];
      if (!isOutboundPurpose(purpose)) {
        return HttpServerResponse.empty({ status: 404 });
      }
      // The frame parsed the body before the router (`ParsedBody`).
      const body = yield* Schema.decodeUnknownEffect(TestCall)(yield* readParams);
      const result = yield* runPurpose(purpose, body.url).pipe(
        Effect.provide(outboundTransportFor(purpose)),
      );
      return HttpServerResponse.jsonUnsafe(result);
    }).pipe(Effect.orDie),
  ),
  HttpRouter.add(
    "GET",
    "/internal/test/outbound/stats",
    Effect.gen(function* () {
      const gateway = yield* OutboundGateway;
      return HttpServerResponse.jsonUnsafe(yield* gateway.stats);
    }).pipe(Effect.orDie),
  ),
);
