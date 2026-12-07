/**
 * Compares the import checks with `Isagentready.Discoverability`.
 * `test/reference/payload.exs` writes the reference.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { sha256 } from "../src/Canonical.ts";
import { checkPayload } from "../src/Payload.ts";

const Summary = Schema.Struct({
  request_id: Schema.String,
  provider: Schema.String,
  model: Schema.String,
  locale: Schema.String,
  provenance: Schema.String,
  content_sha256: Schema.String,
  observations: Schema.Array(
    Schema.Struct({
      probe_key: Schema.String,
      prompt_sha256: Schema.String,
      status: Schema.String,
      position: Schema.NullOr(Schema.Finite),
      citation_url: Schema.NullOr(Schema.String),
      answer_summary: Schema.NullOr(Schema.String),
      evidence_source: Schema.String,
      evidence: Schema.NullOr(Schema.String),
      observed_at_us: Schema.Finite,
    }),
  ),
});

const Case = Schema.Struct({
  text: Schema.String,
  host: Schema.String,
  result: Schema.Union([Schema.Struct({ ok: Summary }), Schema.Struct({ error: Schema.String })]),
});

const Reference = Schema.Struct({
  now_us: Schema.Finite,
  cases: Schema.Array(Case),
});

const texts = import.meta.glob<string>("./fixtures/payload-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Reference))(
    texts["./fixtures/payload-reference.json"],
  ),
);

type Summary = typeof Summary.Type;

const summaryOf = (
  text: string,
  host: string,
): Effect.Effect<Summary | { readonly error: string }> =>
  Effect.gen(function* () {
    const checked = checkPayload(new TextEncoder().encode(text), host, BigInt(reference.now_us));
    if (Result.isFailure(checked)) {
      return { error: checked.failure };
    }
    const normalized = checked.success;
    const observations = yield* Effect.forEach(normalized.observations, (observation) =>
      Effect.map(sha256(observation.probe.prompt), (prompt) => ({
        probe_key: observation.probe.key,
        prompt_sha256: Hex.encode(prompt),
        status: observation.status,
        position: observation.position,
        citation_url: observation.citationUrl,
        answer_summary: observation.answerSummary,
        evidence_source: observation.evidenceSource,
        evidence: observation.evidence,
        observed_at_us: Number(observation.observedAtMicros),
      })),
    );
    return {
      request_id: normalized.requestId,
      provider: normalized.provider,
      model: normalized.model,
      locale: normalized.locale,
      provenance: normalized.provenanceJson,
      content_sha256: Hex.encode(yield* sha256(normalized.contentJson)),
      observations,
    };
  });

describe("import checks", () => {
  it.effect(
    "give the result of Elixir for each reference payload",
    () =>
      Effect.gen(function* () {
        const actual = yield* Effect.forEach(reference.cases, (entry) =>
          summaryOf(entry.text, entry.host),
        );
        Arr.forEach(reference.cases, (entry, index) => {
          expect(actual[index], `${entry.host} ${Str.slice(entry.text, 0, 300)}`).toEqual(
            "ok" in entry.result ? entry.result.ok : entry.result,
          );
        });
        expect(reference.cases.length).toBeGreaterThan(5_000);
      }),
    // About 5 000 payloads: 1 to 5 s, depending on the load of the machine.
    { timeout: 30_000 },
  );
});
