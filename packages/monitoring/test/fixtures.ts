/**
 * Rows for the flow tests: websites, scans with an R2 document, verified
 * sites with a policy.
 */
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as SqlError from "effect/sql/SqlError";
import type { BatchError, QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoredSiteRow, ScanRow, WebsiteRow } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { issueToken } from "../src/Tokens.ts";

export const DAY = 86_400_000;

/** A website of a domain. */
const website = (domain: string): Effect.Effect<WebsiteRow, QueryError, Scanning> =>
  Effect.gen(function* () {
    return yield* (yield* Scanning).findOrCreateWebsite({ url: `https://${domain}`, domain });
  });

/** A completed scan at `at` with a document of the checkpoints. */
export const completedScan = (
  site: WebsiteRow,
  input: {
    readonly at: number;
    readonly score: number | null;
    readonly checkpoints: ReadonlyArray<readonly [string, "pass" | "partial" | "fail" | "skip"]>;
    readonly methodology?: string;
    readonly ruleRevision?: number;
  },
): Effect.Effect<ScanRow, BatchError | ScanDocumentError, Scanning | ScanDocumentStore> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const store = yield* ScanDocumentStore;
    yield* TestClock.setTime(input.at);
    const [scan] = yield* scanning.createScans([{ kind: "fresh", websiteId: site.id }], {
      methodologyVersion: input.methodology ?? currentMethodologyVersion,
      cooldownMs: 0,
    });
    const pending = yield* Effect.fromOption(Option.fromNullishOr(scan)).pipe(Effect.orDie);
    yield* scanning.markRunning(pending.id);
    const document = {
      schema: "scan-document/1",
      scan: {
        id: pending.id,
        ...(input.ruleRevision === undefined ? {} : { rule_revision: input.ruleRevision }),
        score_components: input.score === null ? {} : { stable_core: { score: input.score } },
        profile_results: {},
      },
      categories: [
        {
          category: "discovery",
          checkpoints: Arr.map(input.checkpoints, ([id, status]) => ({
            checkpoint_id: id,
            status,
            name: `Check ${id}`,
          })),
        },
      ],
    };
    const stored = yield* store.put(pending.id, document);
    const completed = yield* scanning.completeScan({
      scanId: pending.id,
      overallScore: input.score,
      letterGrade: input.score === null ? null : "B",
      stableCoreScore: input.score,
      categories: [
        {
          category: "discovery",
          score: 10,
          maxScore: 20,
          weight: 30,
          checkpoints: Arr.map(input.checkpoints, ([id, status]) => ({
            checkpointId: id,
            status,
            score: 1,
            maxScore: 2,
            reasonCode: null,
            evidenceTier: "standard" as const,
            scoreRole: "core" as const,
          })),
        },
      ],
      ranking: {
        overallScore: input.score,
        letterGrade: null,
        profileResults: {},
        v1ProfileResults: null,
        projectionVersion: 2,
      },
      documentSha256: stored.sha256,
    });
    return yield* Effect.fromOption(completed).pipe(Effect.orDie);
  });

/** A verified site with the management token `TOKEN`, a policy on a baseline, and a schedule. */
export const verifiedSite = (
  domain: string,
  options: {
    readonly checkpoints?: ReadonlyArray<readonly [string, "pass" | "partial" | "fail" | "skip"]>;
    readonly schedule?: "daily" | "weekly" | null;
    readonly requiredChecks?: ReadonlyArray<unknown>;
  } = {},
): Effect.Effect<
  VerifiedSite,
  BatchError | ScanDocumentError | SqlError.SqlError,
  Scanning | ScanDocumentStore | Monitoring | SqlClient.SqlClient | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const monitoring = yield* Monitoring;
    const web = yield* website(domain);
    const baseline = yield* completedScan(web, {
      at: 1000,
      score: 80,
      checkpoints: options.checkpoints ?? [
        ["1.1", "pass"],
        ["1.3", "pass"],
      ],
    });
    const id = uuidV4Unsafe();
    const management = yield* issueToken("management");
    const digest = management.digest;
    const tokenFor = management.raw;
    yield* sql`INSERT INTO monitored_sites (id, website_id, status, management_token_digest, ownership_token_version,
        ownership_method, ownership_challenge, challenge_expires_at, ownership_verified_at, ownership_expires_at,
        current_policy_version, locale, inserted_at, updated_at)
      VALUES (${id}, ${web.id}, 'verified', ${digest}, 1, 'file', 'isagentready-domain-verification=fixed',
        ${100 * DAY}, 1000, ${100 * DAY}, 0, 'en', 1000, 1000)`;
    yield* monitoring.createPolicy({
      siteId: id,
      expectedPolicyVersion: 0,
      requestId: uuidV4Unsafe(),
      methodologyVersion: currentMethodologyVersion,
      profile: "stable_core",
      baselineScanId: baseline.id,
      requiredChecks: options.requiredChecks ?? [{ id: "1.1", minimum_status: "pass" }],
      exceptions: [],
      event: null,
    });
    if (options.schedule !== null) {
      yield* sql`UPDATE monitored_sites SET schedule = ${options.schedule ?? "daily"}, next_run_at = ${2 * DAY}
        WHERE id = ${id}`;
    }
    const site = yield* Effect.flatMap(monitoring.getSite(id), (row) =>
      Effect.fromOption(row).pipe(Effect.orDie),
    );
    return { site, website: web, baseline, token: tokenFor };
  });

export type VerifiedSite = {
  readonly site: MonitoredSiteRow;
  readonly website: WebsiteRow;
  readonly baseline: ScanRow;
  readonly token: string;
};
