import * as Schema from "effect/Schema";
import { open } from "../jsonSchema.ts";

export const BenchmarkSnapshot = open(
  Schema.Struct({
    schema_version: Schema.String,
    cohort_version: Schema.String,
    report_version: Schema.String,
    methodology_version: Schema.String,
    profile: Schema.String,
    analysis_version: Schema.String,
    sampling: Schema.optionalKey(
      open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
        description: "Frame definition, selection algorithm version, cohort seed and frame counts",
      }),
    ),
    denominators: open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
      description: "Scheduled, cohort and completed counts, plus counts per stratum",
    }),
    attrition: open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
      description:
        "Counts of failed, unavailable and methodology-mismatch observations, with reasons",
    }),
    limitations: Schema.Array(Schema.String).annotate({
      description: "Sampling limitations that apply to this snapshot",
    }),
    profile_scores: Schema.optionalKey(
      open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
        description: "Profile score distribution, also per stratum",
      }),
    ),
    stable_checkpoints: Schema.optionalKey(
      Schema.Record(
        Schema.String,
        open(
          Schema.Struct({
            denominator: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
            statuses: Schema.optionalKey(
              Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
            ),
            rates: Schema.optionalKey(
              Schema.Record(
                Schema.String,
                Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
              ),
            ),
          }),
          true,
        ),
      ).annotate({
        description:
          "Status counts and rates per legacy checkpoint id. The checkpoint aggregate fields come from these rows.",
      }),
    ),
    evidence_tiers: Schema.optionalKey(
      open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
        description: "Status counts and rates per evidence tier",
      }),
    ),
    compatibility_metrics: Schema.optionalKey(
      open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
        description: "Legacy overall score and grade distributions",
      }),
    ),
    browser_tasks: Schema.optionalKey(
      open(Schema.Record(Schema.String, Schema.Unknown), true).annotate({
        description:
          "Deprecated. The browser probe is removed, so a new snapshot has no browser task counts.",
        deprecated: true,
      }),
    ),
  }),
  true,
)
  .annotate({
    description:
      "Immutable aggregate snapshot with sampling limitations, denominators, attrition, methodology and analysis versions.",
  })
  .annotate({ identifier: "BenchmarkSnapshot" });
