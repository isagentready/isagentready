/**
 * The commerce advice of 4.13 to 4.16 changed after the recordings, and both
 * recordings skip commerce. This test runs the current commerce checkers on a
 * stub transport. It then puts the texts of the recordings in place of the
 * current texts. The advice updates must give the current texts back.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  checkAcp,
  checkAp2,
  checkMpp,
  checkUcp,
} from "@isagentready/scanner/checkers/agent-protocols/commerce";
import type { Checkpoint } from "@isagentready/scanner/checkpoint";
import {
  Fetcher,
  makeFetcher,
  type OutboundTransportShape,
  type TransportRequest,
  type TransportResponse,
} from "@isagentready/scanner/fetcher";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "@isagentready/scanner/json";

type JsonObject = Readonly<Record<string, JsonValue>>;
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { withAdviceUpdates } from "../src/advice-updates.ts";
import { compareResults } from "../src/compare.ts";

const base = "https://shop.test";

/** An OpenAPI document with an operation and no x-payment-info. */
const openApi =
  '{"openapi": "3.1.0", "info": {"title": "Shop", "version": "1.0.0"}, "paths": {"/orders": {"post": {"operationId": "createOrder"}}}}';

const response = (request: TransportRequest): TransportResponse =>
  request.url === `${base}/openapi.json`
    ? {
        status: 200,
        headers: { "content-type": "application/json" },
        body: new TextEncoder().encode(openApi),
        final_url: request.url,
      }
    : { status: 404, headers: {}, body: new Uint8Array(), final_url: request.url };

const transport: OutboundTransportShape = {
  exchange: (request) => Effect.succeed(response(request)),
  tcpReachable: () => Effect.succeed(true),
};

const toJsonText = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** A JSON value of `value`, which holds no undefined field after the round trip. */
const json = (value: unknown): Effect.Effect<JsonValue, Schema.SchemaError> =>
  Effect.map(toJsonText(value), (text) => Result.getOrThrow(decodeJson(text)));

/** The advice texts of the recordings, by checkpoint and field. */
const recordedTexts: Readonly<Record<string, JsonObject>> = {
  "4.13": {
    why: "The Merchant Payments Protocol (MPP) extends OpenAPI with x-payment-info on individual operations so agents know which calls are paid and how to settle them.",
    recommendation:
      "Annotate paid operations in your OpenAPI document with the x-payment-info extension per the Merchant Payments Protocol.",
    references: [
      { title: "Merchant Payments Protocol", url: "https://merchantpaymentsprotocol.org" },
    ],
  },
  "4.14": {
    why: "Universal Commerce Profile (UCP) at /.well-known/ucp publishes a machine-readable profile of a merchant's commerce capabilities so agents can negotiate purchases.",
    recommendation:
      "Serve a Universal Commerce Profile at /.well-known/ucp describing your commerce capabilities.",
    references: [{ title: "Universal Commerce Profile", url: "https://universalcommerce.org" }],
  },
  "4.15": {
    references: [{ title: "Agentic Commerce Protocol", url: "https://agenticcommerce.org" }],
  },
  "4.16": {
    references: [
      { title: "Google A2A Protocol", url: "https://a2a-protocol.org/latest/specification/" },
      {
        title: "AP2 Agent Payments Protocol",
        url: "https://github.com/google/A2A/blob/main/docs/payments.md",
      },
    ],
  },
};

const textsOf = (id: JsonValue | undefined): JsonObject =>
  (typeof id === "string" ? recordedTexts[id] : undefined) ?? {};

const resultOf = (
  checkpoints: ReadonlyArray<unknown>,
): Effect.Effect<JsonValue, Schema.SchemaError> =>
  json({ overall_score: 0, categories: [{ category: "agent_protocols", checkpoints }] });

describe("commerce advice updates", () => {
  it.effect("turn the recorded commerce texts into the current texts", () =>
    Effect.gen(function* () {
      const probed = yield* Effect.all([
        checkMpp(base, true),
        checkUcp(base, true),
        checkAcp(base, true),
      ]).pipe(Effect.provide(Layer.succeed(Fetcher)(makeFetcher(transport))));
      const current: ReadonlyArray<Checkpoint> = [...probed, checkAp2(null, true, "capabilities")];
      const currentJson = yield* json(current);
      const recorded = Arr.map(isJsonArray(currentJson) ? currentJson : [], (checkpoint) =>
        isJsonObject(checkpoint)
          ? Rec.union(checkpoint, textsOf(checkpoint["id"]), (_current, old) => old)
          : checkpoint,
      );
      const currentResult = yield* resultOf(current);
      const recordedResult = yield* resultOf(recorded);

      expect(Arr.map(current, (checkpoint) => checkpoint.status)).toEqual([
        "fail",
        "fail",
        "fail",
        "fail",
      ]);
      expect(compareResults(recordedResult, currentResult)).not.toEqual([]);
      expect(compareResults(withAdviceUpdates(recordedResult), currentResult)).toEqual([]);
    }),
  );
});
