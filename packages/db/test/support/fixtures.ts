import { type EmailAddress, parseEmailAddress } from "@isagentready/email-address";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Option from "effect/Option";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import type { BatchError, QueryError } from "../../src/Errors.ts";
import type { ScanRow, WebsiteRow } from "../../src/Rows.ts";
import { type CategoryResult, type RankingProjection, Scanning } from "../../src/Scanning.ts";

/** The letter grade of a score. Port of the grade bands of `Scoring`. */
const gradeOf = (score: number): ScanRow["letter_grade"] => {
  if (score >= 95) return "A+";
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 40) return "C";
  if (score >= 20) return "D";
  return "F";
};

/** Five categories with one checkpoint each. */
export const defaultCategories: ReadonlyArray<CategoryResult> = Arr.map(
  ["discovery", "structured_data", "semantics", "agent_protocols", "security"] as const,
  (category) => ({
    category,
    score: 10,
    maxScore: 20,
    weight: 20,
    checkpoints: [
      {
        checkpointId: `${category}.1`,
        status: "partial",
        score: 10,
        maxScore: 20,
        reasonCode: null,
        evidenceTier: "standard",
        scoreRole: "core",
      },
    ],
  }),
);

/** A website for a domain. */
export const website = (
  domain: string,
  fields: { readonly category?: string; readonly rankNl?: number } = {},
): Effect.Effect<WebsiteRow, QueryError | SqlError.SqlError, Scanning | SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const sql = yield* SqlClient.SqlClient;
    const row = yield* scanning.findOrCreateWebsite({ url: `https://${domain}`, domain });
    if (fields.category !== undefined) {
      yield* scanning.updateWebsiteCategory(row.id, fields.category);
    }
    if (fields.rankNl !== undefined) {
      yield* sql`UPDATE websites SET rank_nl = ${fields.rankNl} WHERE id = ${row.id}`;
    }
    return row;
  });

/** A pending scan of a website at the current test time. */
export const pendingScan = (
  websiteId: string,
  methodologyVersion = "2026-10-30",
): Effect.Effect<ScanRow, BatchError, Scanning> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const [scan] = yield* scanning.createScans([{ kind: "fresh", websiteId }], {
      methodologyVersion,
      cooldownMs: 0,
    });
    return yield* Effect.fromOption(Option.fromNullishOr(scan)).pipe(Effect.orDie);
  });

const scoredHeadline = {
  status: "scored",
  reason: null,
  categories: [
    { id: "access_discovery", weight: 35, percentage: 50, highlights: [["1.1", "partial", 1, 2]] },
    { id: "readable_content", weight: 35, percentage: 75 },
    { id: "interaction", weight: 15, percentage: 80 },
    { id: "agent_interfaces", weight: 15, percentage: null },
  ],
} as const;

/**
 * A completed scan. The test clock moves to `at` before the scan starts, so
 * `completed_at` equals `at`.
 */
export const completedScan = (
  websiteId: string,
  options: {
    readonly score: number;
    readonly at: number;
    readonly categories?: ReadonlyArray<CategoryResult>;
    readonly headline?: RankingProjection["headline"];
    readonly methodologyVersion?: string;
  },
): Effect.Effect<ScanRow, BatchError, Scanning> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    yield* TestClock.setTime(options.at);
    const scan = yield* pendingScan(websiteId, options.methodologyVersion);
    yield* scanning.markRunning(scan.id);
    const completed = yield* scanning.completeScan({
      scanId: scan.id,
      overallScore: options.score,
      letterGrade: gradeOf(options.score),
      stableCoreScore: options.score,
      categories: options.categories ?? defaultCategories,
      ranking: {
        overallScore: options.score,
        letterGrade: gradeOf(options.score),
        profileResults: { default: { score: options.score } },
        v1ProfileResults: null,
        ...(options.methodologyVersion === "2027-01"
          ? { projectionVersion: 3, headline: options.headline ?? scoredHeadline }
          : { projectionVersion: 2 }),
      },
      documentSha256: new Uint8Array(32).fill(7),
    });
    return yield* Effect.fromOption(completed).pipe(Effect.orDie);
  });

/** A ranked website: a website with one completed scan. */
export const rankedWebsite = (
  domain: string,
  score: number,
  at: number,
  fields: {
    readonly category?: string;
    readonly rankNl?: number;
    readonly methodologyVersion?: string;
  } = {},
): Effect.Effect<
  { readonly website: WebsiteRow; readonly scan: ScanRow },
  BatchError | SqlError.SqlError,
  Scanning | SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const row = yield* website(domain, fields);
    const scan = yield* completedScan(row.id, {
      score,
      at,
      methodologyVersion: fields.methodologyVersion ?? "2027-01",
    });
    return { website: row, scan };
  });

/**
 * A monitored site for a website, with direct SQL. Each site gets its own
 * management token digest.
 */
export const monitoredSite = (
  websiteId: string,
  fields: {
    readonly status?: "pending" | "verified" | "paused" | "ownership_lost";
    readonly ownershipExpiresAt?: number | null;
    readonly schedule?: "daily" | "weekly" | null;
    readonly nextRunAt?: number | null;
  } = {},
): Effect.Effect<string, SqlError.SqlError, SqlClient.SqlClient | SecureRandom.SecureRandom> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const random = yield* SecureRandom.SecureRandom;
    const id = yield* random.uuidV4();
    const digest = yield* random.randomBytes(32);
    const status = fields.status ?? "verified";
    yield* sql`INSERT INTO monitored_sites (id, website_id, status, management_token_digest,
        challenge_expires_at, ownership_expires_at, schedule, next_run_at, inserted_at, updated_at)
      VALUES (${id}, ${websiteId}, ${status}, ${digest}, ${status === "pending" ? 9_999_999_999_999 : null},
        ${fields.ownershipExpiresAt === undefined ? 9_999_999_999_999 : fields.ownershipExpiresAt},
        ${fields.schedule ?? null}, ${fields.nextRunAt ?? null}, 0, 0)`;
    return id;
  });

/** A parsed address for a statement builder. */
export const address = (email: string): EmailAddress => Result.getOrThrow(parseEmailAddress(email));
