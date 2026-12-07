/** Stored scans of the ported Elixir tests (`report_scan/0`, `contract_scan/0`). */
import {
  activeScannerCheckpointIds,
  type MethodologyCategory,
  methodologyVersion,
} from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import type { CheckpointV3, ReportV3 } from "../../src/schema.ts";
import type { StoredCategory, StoredCheckpoint, StoredScan } from "../../src/stored-scan.ts";
import { builder } from "./builder.ts";

export const checkpoint = (
  fields: Partial<StoredCheckpoint> & { readonly checkpoint_id: string },
): StoredCheckpoint => ({
  name: fields.checkpoint_id,
  status: "skip",
  score: 0,
  max_score: 0,
  ...fields,
});

export const category = (
  fields: Partial<StoredCategory> & Pick<StoredCategory, "category">,
): StoredCategory => ({
  score: 0,
  max_score: 0,
  weight: 30,
  checkpoints: [],
  ...fields,
});

/** `report_scan/0` of `public_report_test.exs`. */
export const reportScan = (overrides: Partial<StoredScan> = {}): StoredScan => ({
  id: "11111111-1111-4111-8111-111111111111",
  status: "completed",
  overall_score: 70,
  letter_grade: "B",
  methodology_version: "2026-08-24",
  completed_at: "2026-08-24T10:00:00.000000Z",
  score_components: { stable_core: { score: 70, max_score: 100 } },
  surface_classification: { surfaces: ["website", "api"] },
  categories: [
    category({
      category: "discovery",
      max_score: 10,
      checkpoints: [
        checkpoint({
          checkpoint_id: "1.1",
          name: "robots.txt",
          status: "fail",
          max_score: 10,
          recommendation: "Add a robots.txt file.",
          details: "No robots.txt file was found.",
          evidence_tier: "standard",
          score_role: "core",
          surface_applicability: ["website"],
        }),
      ],
    }),
  ],
  ...overrides,
});

/** `contract_scan/0` of `contract_test.exs`. */
export const contractScan = (overrides: Partial<StoredScan> = {}): StoredScan => ({
  id: "22222222-2222-4222-8222-222222222222",
  status: "completed",
  overall_score: 50,
  letter_grade: "C",
  methodology_version: "2026-08-24",
  completed_at: "2026-09-10T10:00:00.000000Z",
  score_components: { stable_core: { score: 50, max_score: 100 } },
  surface_classification: { surfaces: ["website"] },
  categories: [
    category({
      category: "discovery",
      score: 15,
      max_score: 30,
      checkpoints: [
        checkpoint({
          checkpoint_id: "1.1",
          name: "robots.txt",
          status: "fail",
          max_score: 15,
          recommendation: "Add a robots.txt file.",
          details: "No robots.txt file was found.",
          evidence_tier: "standard",
          score_role: "core",
          surface_applicability: ["website"],
        }),
        checkpoint({
          checkpoint_id: "1.3",
          name: "XML sitemap",
          status: "pass",
          score: 15,
          max_score: 15,
          details: "A sitemap was found.",
          evidence_tier: "standard",
          score_role: "core",
          surface_applicability: ["website"],
        }),
      ],
    }),
  ],
  ...overrides,
});

const scored: ReadonlyArray<Exclude<MethodologyCategory, "training_exposure">> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

/**
 * A complete scan under the current methodology: every scanner checkpoint
 * of every scored category passes. It replaces the reference fetcher scan of
 * `ScoreValidityFixtures`.
 */
export const completeCurrentScan = (overrides: Partial<StoredScan> = {}): StoredScan => ({
  ...reportScan({
    methodology_version: methodologyVersion,
    overall_score: 100,
    letter_grade: "A+",
    score_components: { stable_core: { score: 100, max_score: 100, complete: true } },
    surface_classification: { surfaces: ["website"] },
  }),
  categories: Arr.map(scored, (name) => {
    const checkpoints = Arr.map(activeScannerCheckpointIds(name, methodologyVersion), (id) =>
      checkpoint({
        checkpoint_id: id,
        status: "pass",
        score: 10,
        max_score: 10,
        score_role: "core",
      }),
    );
    return category({
      category: name,
      score: checkpoints.length * 10,
      max_score: checkpoints.length * 10,
      checkpoints,
    });
  }),
  ...overrides,
});

/** `build_v3/3` that must succeed. */
export const v3 = (
  scan: StoredScan,
  domain = "example.com",
  options: Parameters<typeof builder.buildV3>[2] = {},
): ReportV3 => Result.getOrThrow(builder.buildV3(scan, domain, options));

export const checkpointOf = (report: ReportV3, id: string): CheckpointV3 => {
  const found = Arr.findFirst(
    Arr.flatMap(report.categories, (entry) => entry.checkpoints),
    (entry) => entry.id === id,
  );
  return Result.getOrThrow(Result.fromOption(found, () => `no checkpoint ${id}`));
};
