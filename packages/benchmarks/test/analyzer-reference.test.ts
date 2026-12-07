/**
 * Compares `analyze` and `comparable` with `Isagentready.Benchmarks.Analyzer`
 * on generated inputs. `test/reference/analyzer.exs` writes the reference.
 * Published snapshots must stay reproducible, so the test allows one stated
 * difference only: the browser probe is removed. The Elixir snapshot has
 * `browser_tasks` counts and compares probe versions; the port has neither.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import { analyze, comparable } from "../src/Analyzer.ts";

const Checkpoint = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  evidence_tier: Schema.NullOr(Schema.String),
});

const Observation = Schema.Struct({
  status: Schema.String,
  reason_code: Schema.NullOr(Schema.String),
  industry: Schema.NullOr(Schema.String),
  profile_score: Schema.NullOr(Schema.Finite),
  overall_score: Schema.NullOr(Schema.Finite),
  grade: Schema.NullOr(Schema.String),
  checkpoints: Schema.Array(Checkpoint),
});

const Case = Schema.Struct({
  input: Schema.Struct({
    cohort: Schema.Struct({
      version: Schema.String,
      total: Schema.Int,
      definition: Schema.Unknown,
      selection_algorithm_version: Schema.NullOr(Schema.String),
      cohort_seed: Schema.NullOr(Schema.String),
      frame_counts: Schema.Unknown,
    }),
    report: Schema.Struct({
      version: Schema.String,
      methodology_version: Schema.String,
      profile: Schema.String,
      analysis_version: Schema.String,
    }),
    observations: Schema.Array(Observation),
  }),
  output: Schema.Unknown,
});

const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

const Comparison = Schema.Struct({
  left: Schema.Record(Schema.String, Schema.Unknown),
  right: Schema.Record(Schema.String, Schema.Unknown),
  output: Schema.String,
});

const texts = import.meta.glob<string>("./fixtures/analyzer-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(
    Schema.fromJsonString(
      Schema.Struct({ cases: Schema.Array(Case), comparisons: Schema.Array(Comparison) }),
    ),
  )(texts["./fixtures/analyzer-reference.json"]),
);

/** The stated difference: the Elixir snapshot without its `browser_tasks` counts. */
const withoutBrowserTasks = (output: unknown): unknown =>
  Option.match(decodeFields(output), {
    onNone: () => output,
    onSome: (fields) => Rec.remove(fields, "browser_tasks"),
  });

/** The stated difference: the port does not compare probe versions. */
const withoutProbeComparison = (output: string): string =>
  output === "probe_versions_mismatch" ? "ok" : output;

describe("the analyzer against the Elixir reference", () => {
  it("gives the Elixir snapshot for every generated wave", () => {
    for (const [index, entry] of reference.cases.entries()) {
      expect(analyze(entry.input), `case ${index}`).toStrictEqual(
        withoutBrowserTasks(entry.output),
      );
    }
    expect(reference.cases).toHaveLength(300);
  });

  it("gives the Elixir comparison for every generated pair", () => {
    expect(Arr.map(reference.comparisons, ({ left, right }) => comparable(left, right))).toEqual(
      Arr.map(reference.comparisons, ({ output }) => withoutProbeComparison(output)),
    );
  });
});
