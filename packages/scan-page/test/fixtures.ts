/**
 * Synthetic stored scans for the scan page. No value comes from a real site.
 * The web tests and the stack lane use the same scans.
 */
import type {
  StoredCategory,
  StoredCheckpoint,
  StoredScan,
} from "@isagentready/report/stored-scan";
import {
  activeScannerCheckpointIds,
  checkpointMetadata,
  methodologyVersion,
} from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { ScanPageInput } from "../src/build.ts";

const checkpoint = (
  fields: Partial<StoredCheckpoint> & { readonly checkpoint_id: string },
): StoredCheckpoint => ({
  name: fields.checkpoint_id,
  status: "skip",
  score: 0,
  max_score: 0,
  ...fields,
});

const scoredCategories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

const weights: Readonly<Record<(typeof scoredCategories)[number], number>> = {
  discovery: 30,
  structured_data: 20,
  semantics: 20,
  agent_protocols: 15,
  security: 15,
};

/** The status of the n-th checkpoint of a category: mostly pass, some fail, one partial. */
const statusAt = (index: number): StoredCheckpoint["status"] => {
  if (index % 5 === 1) {
    return "fail";
  }
  return index % 7 === 3 ? "partial" : "pass";
};

const scores: Readonly<Record<StoredCheckpoint["status"], number>> = {
  pass: 10,
  partial: 5,
  fail: 0,
  skip: 0,
};

/** The fields of a checkpoint that fails or is partial. */
const failingFields = (id: string, status: StoredCheckpoint["status"]) =>
  status === "pass"
    ? { recommendation: null, reason_code: null }
    : { recommendation: `Fix checkpoint ${id}.`, reason_code: "example_missing" };

const currentCheckpoint = (id: string, index: number): StoredCheckpoint => {
  const status = statusAt(index);
  const metadata = checkpointMetadata(id, methodologyVersion);
  return checkpoint({
    checkpoint_id: id,
    name: `Checkpoint ${id}`,
    status,
    score: scores[status],
    max_score: 10,
    details: `Details of ${id}.`,
    why: `Why ${id} matters.`,
    code_example: status === "fail" ? `<meta name="example" content="${id}">` : null,
    references: [{ title: "Specification", url: "https://example.org/spec" }],
    evidence_tier: metadata?.evidence_tier ?? "standard",
    score_role: metadata?.score_role ?? "core",
    profile_applicability: [...(metadata?.profiles ?? [])],
    ...failingFields(id, status),
  });
};

const categoryOf = (
  name: (typeof scoredCategories)[number],
  checkpoints: ReadonlyArray<StoredCheckpoint>,
): StoredCategory => ({
  category: name,
  score: Arr.reduce(checkpoints, 0, (sum, item) => sum + item.score),
  max_score: Arr.reduce(checkpoints, 0, (sum, item) => sum + item.max_score),
  weight: weights[name],
  checkpoints,
});

/** A completed scan under the current methodology with passes, failures and partials. */
export const currentScan = (overrides: Partial<StoredScan> = {}): StoredScan => ({
  id: "0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90",
  status: "completed",
  overall_score: 72,
  letter_grade: "B",
  methodology_version: methodologyVersion,
  completed_at: "2026-11-20T10:00:00.000000Z",
  score_components: { stable_core: { score: 72, max_score: 100, complete: true } },
  surface_classification: { surfaces: ["website"] },
  profile_results: {
    ai_search_visibility: {
      score: 80,
      applicable: true,
      applicable_score: 40,
      applicable_max_score: 50,
    },
  },
  training_exposure: {
    checks: [
      { id: "te.1", name: "Common Crawl presence", status: "found", details: "Found." },
      { id: "te.2", name: "Training crawler blocking", status: "not_found", details: "None." },
      { id: "te.3", name: "TDMRep declaration", status: "found", details: "Found." },
      { id: "te.4", name: "ai.txt policy", status: "not_found", details: "None." },
    ],
  },
  waf_info: { detected: false, provider: null },
  categories: Arr.map(scoredCategories, (name) =>
    categoryOf(
      name,
      Arr.map(activeScannerCheckpointIds(name, methodologyVersion), currentCheckpoint),
    ),
  ),
  ...overrides,
});

/** `currentScan` of a site with an API: the API checkpoints of Agent interfaces apply. */
export const apiScan = (): StoredScan =>
  currentScan({ surface_classification: { surfaces: ["website", "api"] } });

/** The scan before `currentScan`: every failure of the current scan passed, one pass failed. */
export const previousScan = (): StoredScan => {
  const base = currentScan({
    id: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
    completed_at: "2026-11-10T10:00:00.000000Z",
  });
  return {
    ...base,
    categories: Arr.map(base.categories, (category) => ({
      ...category,
      checkpoints: Arr.map(category.checkpoints, (item, index) =>
        index === 0
          ? { ...item, status: "fail" as const, score: 0 }
          : item.status === "pass"
            ? item
            : { ...item, status: "pass" as const, score: item.max_score },
      ),
    })),
  };
};

/** A completed scan under an older methodology version. */
export const olderScan = (): StoredScan => ({
  id: "5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716",
  status: "completed",
  overall_score: 70,
  letter_grade: "B",
  methodology_version: "2026-08-24",
  completed_at: "2026-08-24T10:00:00.000000Z",
  score_components: { stable_core: { score: 70, max_score: 100 } },
  surface_classification: { surfaces: ["website"] },
  categories: [
    {
      category: "discovery",
      score: 0,
      max_score: 10,
      weight: 30,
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
        }),
      ],
    },
  ],
});

const longValue = Str.repeat(50_000)("A");

/** Every text a scanned site can control, with markup, a script URL and invisible characters. */
export const hostileText = {
  markup: '<img src=x onerror="alert(1)"><script>alert(2)</script>',
  scriptUrl: "javascript:alert(3)",
  dataUrl: "data:text/html,<script>alert(4)</script>",
  long: longValue,
  controls: "before\u0000\u0007\u001b[31mafter",
  bidi: "safe‮txt.exe",
  placeholder: "%{domain} and %{count}",
} as const;

/** A completed scan whose site-controlled values are hostile. */
export const hostileScan = (): StoredScan => {
  const base = currentScan({ id: "deadbeef-0000-4000-8000-00000000beef" });
  const [first, ...rest] = base.categories;
  if (first === undefined) {
    return base;
  }
  const [firstCheckpoint, ...otherCheckpoints] = first.checkpoints;
  if (firstCheckpoint === undefined) {
    return base;
  }
  const hostile: StoredCheckpoint = {
    ...firstCheckpoint,
    status: "fail",
    score: 0,
    details: `Found %{value} on the page. ${hostileText.controls} ${hostileText.bidi}`,
    details_bindings: { value: `${hostileText.markup} ${hostileText.placeholder}` },
    recommendation: `${hostileText.markup} ${hostileText.long}`,
    why: hostileText.bidi,
    code_example: hostileText.markup,
    references: [
      { title: hostileText.markup, url: hostileText.scriptUrl },
      { title: "data", url: hostileText.dataUrl },
      { title: "fine", url: "https://example.org/fine" },
    ],
    reason_code: hostileText.markup,
  };
  return {
    ...base,
    waf_info: { detected: true, provider: `${hostileText.markup}${hostileText.long}` },
    training_exposure: {
      checks: [
        {
          id: "te.1",
          name: hostileText.markup,
          status: "found",
          details: "Found %{url}.",
          details_bindings: { url: hostileText.scriptUrl },
        },
      ],
    },
    categories: [{ ...first, checkpoints: [hostile, ...otherCheckpoints] }, ...rest],
  };
};

/** The input of `buildScanPage` for a stored scan. */
export const pageInput = (
  stored: StoredScan | null,
  overrides: Partial<ScanPageInput> = {},
): ScanPageInput => ({
  locale: "en",
  site: "isagentready",
  domain: "example.com",
  snapshot: false,
  scan: {
    id: stored?.id ?? "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
    status: stored?.status ?? "pending",
    error_message: null,
    methodology_version: stored?.methodology_version ?? methodologyVersion,
    completed_at:
      stored?.completed_at === null || stored === null ? null : Date.parse(stored.completed_at),
  },
  queuePosition: 0,
  history: [],
  stored,
  compareTo: null,
  compared: null,
  website: { latest_ranked_scan_id: stored?.id ?? null, latest_ranked_overall_score: 72 },
  ...overrides,
});
