import * as Schema from "effect/Schema";
import { open } from "../jsonSchema.ts";
import {
  BrowserTaskEvidence,
  Category,
  ProfileApplicabilityShape2,
  ProfileResults,
  StatusShape,
} from "./Scans.ts";

export const RankingSummary = open(
  Schema.Struct({
    id: Schema.String.annotate({ format: "uuid" }),
    domain: Schema.String.annotate({ examples: ["example.com"] }),
    status: StatusShape,
    overall_score: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    letter_grade: Schema.Literals(["F", "D", "C", "B", "A", "A+"]),
    methodology_version: Schema.String,
    profiles: ProfileResults,
    scan_duration_ms: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    completed_at: Schema.String.annotate({ format: "date-time" }),
    categories: Schema.Array(Category),
    browser_tasks: Schema.optionalKey(
      Schema.Array(BrowserTaskEvidence).annotate({
        description:
          "Deprecated. The browser probe is removed, and ranking responses never include this field. It stays for compatibility.",
        deprecated: true,
      }),
    ),
  }),
)
  .annotate({ description: "Compact scan summary returned by the V1 rankings endpoint." })
  .annotate({ identifier: "RankingSummary" });

export const NullableCompactProfile = Schema.NullOr(
  open(
    Schema.Struct({
      id: ProfileApplicabilityShape2,
      score: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
      applicable: Schema.Boolean,
    }),
  ),
).annotate({ identifier: "NullableCompactProfile" });

export const CompactRankingEntry = open(
  Schema.Struct({
    domain: Schema.String,
    overall_score: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    letter_grade: Schema.Literals(["F", "D", "C", "B", "A", "A+"]),
    profile: NullableCompactProfile,
    methodology_version: Schema.String,
    completed_at: Schema.NullOr(Schema.String).annotate({ format: "date-time" }),
  }),
).annotate({ identifier: "CompactRankingEntry" });

export const CompactRankingsPage = open(
  Schema.Struct({
    entries: Schema.Array(CompactRankingEntry),
    total: Schema.Int,
    page: Schema.Int,
    per_page: Schema.Int,
    total_pages: Schema.Int,
  }),
).annotate({ identifier: "CompactRankingsPage" });

export const CompactProfile = open(
  Schema.Struct({
    id: ProfileApplicabilityShape2,
    score: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
    applicable: Schema.Boolean,
  }),
).annotate({ identifier: "CompactProfile" });
