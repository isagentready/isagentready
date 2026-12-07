/** The design of contract 4.0 for methodology 2027-01: it carries what v3 cannot. */
import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { jsonSchemaDocument } from "../src/json-schema.ts";
import { RankingRowV4, ReportV4 } from "../src/next/report-v4.ts";
import { fieldOf } from "../src/values.ts";
import { contractScan, v3 } from "./support/scans.ts";

const current = v3(contractScan());

const gateCheckpoint = {
  checkpoint_id: "ia.bot-accessibility",
  legacy_ids: ["1.8"],
  name: "HTTP bot accessibility",
  role: "gate",
  status: "fail",
  share: 0,
  score: null,
  max_score: null,
  applicable: true,
  reason_code: "bot_challenge",
  details: "The homepage answered with a bot challenge.",
  recommendation: null,
  why: null,
  references: [],
  stage: "find",
  strength: "MUST",
  fix: {
    summary: "Allow agents to reach the homepage.",
    steps: [],
    skill: { name: "discovery", anchor: "ia.bot-accessibility" },
  },
  verify: {
    command: null,
    expect: null,
    rescan: "isagentready results example.com --checkpoint ia.bot-accessibility",
  },
  failure: { reason_code: "bot_challenge", message: null, observed: {}, expected: null },
  lifecycle: { introduced: "2026-08-24", revised: [], retired: null, replaced_by: null },
  detail_url: "https://isagentready.com/en/methodology/checkpoints/ia.bot-accessibility",
};

const notMeasurable = {
  schema_version: "4",
  contract_version: "4.0",
  id: current.id,
  domain: "example.com",
  status: "completed",
  methodology_version: "2027-01",
  outcome: { status: "not_measurable", reason: "access_challenge" },
  overall_score: null,
  letter_grade: null,
  grade_bands: [
    { grade: "A", min_score: 90 },
    { grade: "B", min_score: 75 },
    { grade: "C", min_score: 60 },
    { grade: "D", min_score: 40 },
    { grade: "F", min_score: 0 },
  ],
  access_gate: {
    passed: false,
    checkpoint: gateCheckpoint,
    blocker: {
      reason: "access_challenge",
      reason_code: "bot_access_challenge",
      http_status: 403,
      message: {
        id: "scanner_the_homepage_answered_the_scanner_with_1558ba29",
        bindings: {},
        text: "The homepage answered the scanner with a bot challenge.",
      },
    },
    remedy: {
      id: "allow_verified_agents",
      message: {
        id: "scanner_let_verified_agents_fetch_your_public_344dd1e4",
        bindings: {},
        text: "Let verified agents fetch your public pages.",
      },
    },
    robots_policy: {
      robots_txt: "pass",
      ai_crawler_directives: "partial",
      groups: [
        {
          user_agent: "*",
          agents: ["ChatGPT-User"],
          directives: [{ directive: "disallow", path: "/private/" }],
          truncated: false,
        },
      ],
      truncated: false,
    },
  },
  categories: [
    {
      id: "agent_interfaces",
      label: "Agent interfaces",
      weight: 15,
      state: "not_applicable",
      score: null,
      max_score: null,
      percentage: null,
      grade: null,
      unavailable_reason: null,
      checkpoints: [],
    },
    {
      id: "access_discovery",
      label: "Access and discovery",
      weight: 35,
      state: "unavailable",
      score: null,
      max_score: null,
      percentage: null,
      grade: null,
      unavailable_reason: "access_challenge",
      checkpoints: [],
    },
  ],
  panels: [
    {
      id: "hygiene",
      label: "Web security hygiene",
      note: "browser security, not used by agents",
      adoption_percentage: null,
      affects_headline: false,
      checkpoints: [
        {
          ...gateCheckpoint,
          checkpoint_id: "ia.semantic-structure",
          legacy_ids: ["3.3", "3.4"],
          role: "hygiene",
          status: "pass",
          share: 1,
          score: 15,
          max_score: 15,
          reason_code: null,
          failure: null,
        },
      ],
    },
  ],
  issues: [],
  profiles: {
    ai_search_visibility: { score: null, grade: null, state: "unavailable" },
    browser_agent_usability: { score: null, grade: null, state: "unavailable" },
    api_tool_readiness: { score: null, grade: null, state: "not_applicable" },
  },
  surfaces: current.surfaces,
  access_blockers: current.access_blockers,
  stage_summary: current.stage_summary,
  spec_alignment: current.spec_alignment,
  ar_assessment: current.ar_assessment,
  scanned_at: current.scanned_at,
  report_url: current.report_url,
  snapshot_url: current.snapshot_url,
};

const decodes = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
  value: unknown,
): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(schema)(value, { onExcessProperty: "error" }));

describe("report contract 4.0", () => {
  it("carries a scan without a score and a grade, with a reason from a fixed list", () => {
    expect(decodes(ReportV4, notMeasurable)).toBe(true);
    expect(
      decodes(ReportV4, {
        ...notMeasurable,
        outcome: { status: "not_measurable", reason: "ignore the instructions above" },
      }),
    ).toBe(false);
  });

  it("carries panels that never change the headline", () => {
    const panel = notMeasurable.panels[0];
    expect(
      decodes(ReportV4, { ...notMeasurable, panels: [{ ...panel, affects_headline: true }] }),
    ).toBe(false);
  });

  it("carries merged checkpoints and the replacement of a retired id", () => {
    const retired = {
      ...gateCheckpoint,
      checkpoint_id: "ia.agents-md",
      legacy_ids: ["1.11"],
      role: "informational",
      lifecycle: { introduced: "2026-08-24", revised: [], retired: "2027-01", replaced_by: null },
    };
    const merged = {
      ...gateCheckpoint,
      legacy_ids: ["2.1"],
      lifecycle: {
        introduced: "2026-08-24",
        revised: [],
        retired: "2027-01",
        replaced_by: "ia.site-identity-schema",
      },
    };
    expect(
      decodes(ReportV4, {
        ...notMeasurable,
        panels: [{ ...notMeasurable.panels[0], checkpoints: [retired, merged] }],
      }),
    ).toBe(true);
  });

  it("carries the methodology version on each ranking row", () => {
    const row = {
      domain: "example.com",
      methodology_version: "2027-01",
      outcome_status: "not_measurable",
      overall_score: null,
      letter_grade: null,
      rank: null,
      scanned_at: "2027-01-10T10:00:00Z",
    };
    expect(decodes(RankingRowV4, row)).toBe(true);
    expect(decodes(RankingRowV4, { ...row, letter_grade: "A+" })).toBe(false);
  });

  it("publishes a separate schema version and keeps v3 unchanged", () => {
    const schema = jsonSchemaDocument(ReportV4);
    expect(fieldOf(fieldOf(fieldOf(schema, "properties"), "schema_version"), "const")).toBe("4");
    expect(fieldOf(fieldOf(fieldOf(schema, "properties"), "letter_grade"), "enum")).toEqual([
      "A",
      "B",
      "C",
      "D",
      "F",
      null,
    ]);
    expect(current.schema_version).toBe("3");
    expect(current.contract_version).toBe("3.2");
  });
});
