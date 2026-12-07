/**
 * The port against the answers of the Elixir code for generated inputs.
 * `scripts/elixir-reference.exs` writes the reference file; see its header.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { maskEmail, opaqueKey } from "../src/EventData.ts";
import { evaluate, type EvaluatedScan } from "../src/Evaluator.ts";
import { parseIsoMicros } from "../src/Values.ts";
import { classifyWebhookResponse } from "../src/Webhook.ts";
import referenceText from "./fixtures/elixir-reference.json?raw";

const Checkpoint = Schema.Struct({
  checkpoint_id: Schema.String,
  status: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  why: Schema.optional(Schema.NullOr(Schema.String)),
  recommendation: Schema.optional(Schema.NullOr(Schema.String)),
});

const ScanInput = Schema.Struct({
  id: Schema.String,
  status: Schema.Literals(["pending", "running", "completed", "failed", "canceled"]),
  methodology_version: Schema.NullOr(Schema.String),
  overall_score: Schema.NullOr(Schema.Finite),
  score_components: Schema.Unknown,
  profile_results: Schema.Unknown,
  checkpoints: Schema.Array(Checkpoint),
});

const Reference = Schema.Struct({
  evaluations: Schema.Array(
    Schema.Struct({
      policy: Schema.Struct({
        id: Schema.String,
        monitored_site_id: Schema.String,
        version: Schema.Finite,
        schema_version: Schema.String,
        profile: Schema.String,
        required_checks: Schema.Array(Schema.Unknown),
        exceptions: Schema.Array(Schema.Unknown),
      }),
      baseline: ScanInput,
      current: ScanInput,
      evaluated_at_ms: Schema.Finite,
      result: Schema.Unknown,
    }),
  ),
  iso: Schema.Array(Schema.Struct({ text: Schema.String, micros: Schema.NullOr(Schema.Finite) })),
  masks: Schema.Array(Schema.Struct({ email: Schema.String, masked: Schema.String })),
  opaque_keys: Schema.Array(
    Schema.Struct({
      prefix: Schema.String,
      value: Schema.Union([Schema.String, Schema.Finite]),
      key: Schema.String,
    }),
  ),
  webhook_responses: Schema.Array(
    Schema.Struct({
      status: Schema.Finite,
      retry_after: Schema.NullOr(Schema.String),
      class: Schema.Unknown,
    }),
  ),
});

const loadReference = Schema.decodeEffect(Schema.fromJsonString(Reference))(referenceText);

const toScan = (input: typeof ScanInput.Type): EvaluatedScan => ({
  id: input.id,
  status: input.status,
  methodologyVersion: input.methodology_version,
  overallScore: input.overall_score,
  scoreComponents: input.score_components,
  profileResults: input.profile_results,
  checkpoints: Arr.map(input.checkpoints, (checkpoint) => ({
    checkpointId: checkpoint.checkpoint_id,
    status: checkpoint.status,
    name: checkpoint.name ?? null,
    why: checkpoint.why ?? null,
    recommendation: checkpoint.recommendation ?? null,
  })),
});

describe("Elixir reference", () => {
  it.effect("evaluates every generated case as Elixir does", () =>
    Effect.gen(function* () {
      const data = yield* loadReference;
      expect(data.evaluations.length).toBeGreaterThanOrEqual(431);
      for (const [index, item] of data.evaluations.entries()) {
        const result = evaluate(
          {
            id: item.policy.id,
            monitoredSiteId: item.policy.monitored_site_id,
            version: item.policy.version,
            schemaVersion: item.policy.schema_version,
            profile: item.policy.profile,
            requiredChecks: item.policy.required_checks,
            exceptions: item.policy.exceptions,
          },
          toScan(item.baseline),
          toScan(item.current),
          item.evaluated_at_ms,
        );
        expect({ index, result: result.result }).toEqual({ index, result: item.result });
      }
    }),
  );

  it.effect("parses ISO 8601 times as DateTime.from_iso8601/1 does", () =>
    Effect.gen(function* () {
      const data = yield* loadReference;
      for (const item of data.iso) {
        expect({ text: item.text, micros: parseIsoMicros(item.text) ?? null }).toEqual(item);
      }
    }),
  );

  it.effect("masks addresses as Elixir does", () =>
    Effect.gen(function* () {
      const data = yield* loadReference;
      for (const item of data.masks) {
        expect(maskEmail(item.email)).toBe(item.masked);
      }
    }),
  );

  it.effect("makes the same opaque keys", () =>
    Effect.gen(function* () {
      const data = yield* loadReference;
      for (const item of data.opaque_keys) {
        expect(yield* opaqueKey(item.prefix, item.value)).toBe(item.key);
      }
    }),
  );

  it.effect("classifies webhook responses as Elixir does", () =>
    Effect.gen(function* () {
      const data = yield* loadReference;
      for (const item of data.webhook_responses) {
        const headers: Record<string, string> =
          item.retry_after === null ? {} : { "retry-after": item.retry_after };
        const expected =
          typeof item.class === "object" && item.class !== null && "retryAfterSeconds" in item.class
            ? item.class
            : { ...(typeof item.class === "object" ? item.class : {}) };
        const actual = classifyWebhookResponse({ status: item.status, headers });
        expect(actual.kind === "retry" ? actual : { kind: actual.kind }).toEqual(expected);
      }
    }),
  );
});
