/**
 * The checkpoints, issues and panels of report contract 4.0. A mutation run
 * of `src/v4.ts` found each case without a test.
 */
import { describe, expect, it } from "@effect/vitest";
import { localizeDefinition } from "@isagentready/scanner/checkpoint-catalog/definition";
import { definitions202701 } from "@isagentready/scanner/checkpoint-catalog-2027-01";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { buildV4 } from "../src/v4.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { builder, catalog } from "./support/builder.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { catalogTexts } from "./support/texts.ts";

type Dependencies = Parameters<typeof buildV4>[1];

const build = (scan: StoredScan, dependencies: Dependencies = { texts: catalogTexts, catalog }) =>
  Result.getOrThrow(buildV4(builder, dependencies, scan, "example.com", { locale: "en" }));

type Report = ReturnType<typeof build>;

const checkpointsOf = (report: Report) => [
  ...(report.access_gate.checkpoint === null ? [] : [report.access_gate.checkpoint]),
  ...Arr.flatMap(report.categories, (category) => category.checkpoints),
  ...Arr.flatMap(report.panels, (panel) => panel.checkpoints),
];

const checkpointOf = (report: Report, stableId: string) =>
  Arr.findFirst(checkpointsOf(report), (checkpoint) => checkpoint.checkpoint_id === stableId).pipe(
    (found) => (found._tag === "Some" ? found.value : undefined),
  );

/** A scan with one stored checkpoint at a score of `score` out of 10. */
const withScore = (scan: StoredScan, id: string, score: number): StoredScan => ({
  ...scan,
  categories: Arr.map(scan.categories, (category) => ({
    ...category,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
      checkpoint.checkpoint_id === id
        ? { ...checkpoint, status: "partial", score, max_score: 10 }
        : checkpoint,
    ),
  })),
});

/** The stored training exposure checks of a scan, with one status each. */
const withUsage = (scan: StoredScan, statuses: Readonly<Record<string, string>>): StoredScan => ({
  ...scan,
  training_exposure: {
    summary: "",
    checks: Arr.map(Rec.toEntries(statuses), ([id, status]) => ({
      id,
      name: id,
      status,
      details: "",
      extra: null,
    })),
  },
});

/** A scan with an API and an MCP server, and the given overrides. */
const interfaceScan = (overrides: Parameters<typeof scan2027>[0]): StoredScan => ({
  ...scan2027(overrides),
  surface_classification: { surfaces: ["website", "api", "mcp"] },
});

const prefix = "https://isagentready.com/en/methodology/checkpoints/";

describe("report 4.0: the issues", () => {
  it("gives the open points as the gain, and a high priority from 10 points", () => {
    const report = build(withScore(scan2027({ "1.1": { status: "fail" } }), "1.3", 4));
    expect(
      Arr.map(report.issues, (issue) => [
        issue.checkpoint_id,
        issue.potential_gain,
        issue.priority,
      ]),
    ).toEqual([
      ["ia.robots-txt", 10, "high"],
      ["ia.xml-sitemap", 6, "medium"],
    ]);
  });

  it("orders the issues by headline score impact, then by gain, then by stable id", () => {
    const report = build(
      scan2027({
        "3.2": { status: "fail" },
        "1.3": { status: "fail" },
        "1.2": { status: "fail" },
        "1.1": { status: "fail" },
      }),
    );
    expect(Arr.map(report.issues, (issue) => issue.checkpoint_id)).toEqual([
      "ia.ai-crawler-directives",
      "ia.robots-txt",
      "ia.xml-sitemap",
      "ia.heading-hierarchy",
    ]);
    // 4.22 (5 points) comes before 4.20 (15 points) in the methodology and by stable id.
    const interfaces = build(
      interfaceScan({ "4.22": { status: "fail" }, "4.20": { status: "fail" } }),
    );
    expect(Arr.map(interfaces.issues, (issue) => issue.checkpoint_id)).toEqual([
      "ia.mcp-live",
      "ia.api-errors",
    ]);
  });
});

describe("report 4.0: the checkpoints", () => {
  it("links each checkpoint to its page by stable id", () => {
    const checkpoints = checkpointsOf(build(withUsage(scan2027(), { "te.2": "found" })));
    expect(
      Arr.filter(
        checkpoints,
        (checkpoint) => checkpoint.detail_url !== `${prefix}${checkpoint.checkpoint_id}`,
      ),
    ).toEqual([]);
    expect(Arr.some(checkpoints, (checkpoint) => checkpoint.role === "usage_preference")).toBe(
      true,
    );
  });

  it("gives a failure only to a failing checkpoint", () => {
    const report = build(scan2027({ "1.1": { status: "fail" } }));
    expect(checkpointOf(report, "ia.robots-txt")?.failure?.reason_code).toBe("unspecified");
    const partial = build(withScore(scan2027(), "1.3", 4));
    expect(checkpointOf(partial, "ia.xml-sitemap")?.failure?.reason_code).toBe("unspecified");
    expect(
      Arr.filter(
        checkpointsOf(report),
        (checkpoint) => checkpoint.status === "pass" && checkpoint.failure !== null,
      ),
    ).toEqual([]);
  });

  it("marks the new checkpoints as introduced in 2027-01", () => {
    const checkpoints = checkpointsOf(build(scan2027()));
    expect(
      Arr.flatMap(checkpoints, (checkpoint) =>
        checkpoint.lifecycle.introduced === "2027-01" ? [checkpoint.checkpoint_id] : [],
      ),
    ).toEqual(["ia.semantic-structure", "ia.site-identity-schema", "ia.agent-auth-metadata"]);
  });

  it("takes the fix and verify texts of each checkpoint from the catalog of 2027-01", () => {
    const definitions = new Map(
      Arr.map(definitions202701(catalog), (definition) => [definition.id, definition] as const),
    );
    for (const locale of ["en", "nl"] as const) {
      const report = Result.getOrThrow(
        buildV4(builder, { texts: catalogTexts, catalog }, scan2027(), "example.com", { locale }),
      );
      const checkpoints = checkpointsOf(report);
      expect(Arr.map(checkpoints, (checkpoint) => checkpoint.checkpoint_id)).toContain(
        "ia.agent-auth-metadata",
      );
      for (const checkpoint of checkpoints) {
        const definition = definitions.get(checkpoint.checkpoint_id);
        const texts = definition === undefined ? null : localizeDefinition(definition, locale);
        expect([
          checkpoint.fix.skill.anchor,
          checkpoint.fix.summary,
          Arr.map(checkpoint.fix.steps, (step) => step.action),
          checkpoint.verify.expect,
        ]).toEqual([
          checkpoint.checkpoint_id,
          texts?.fix.summary,
          Arr.map(texts?.fix.steps ?? [], (step) => step.action),
          texts?.verify.expect,
        ]);
        expect(checkpoint.verify.rescan).toContain(checkpoint.checkpoint_id);
      }
    }
  });

  it("gives a failure the expected result of the 2027-01 catalog, in both locales", () => {
    const expectedIn = (locale: "en" | "nl"): string | null | undefined =>
      Result.getOrThrow(
        buildV4(
          builder,
          { texts: catalogTexts, catalog },
          scan2027({ "1.8": { status: "fail" } }),
          "example.com",
          { locale },
        ),
      ).access_gate.checkpoint?.failure?.expected;
    expect(expectedIn("en")).toBe(
      "HTTP 2xx with the content of the home page, not a bot challenge",
    );
    expect(expectedIn("nl")).toBe("HTTP 2xx met de inhoud van de homepage, geen bot-challenge");
  });

  it("has a Dutch text for each expected result of the 2027-01 catalog", () => {
    expect(
      Arr.filter(
        Arr.flatMap(definitions202701(catalog), ({ expected }) => Arr.fromNullishOr(expected)),
        (expected) => !catalogTexts.lookup("scanner", "nl", expected),
      ),
    ).toEqual([]);
  });

  it("keeps a valid catalog reference, stage and step language, and drops the others", () => {
    const longTitle = { kind: "spec", title: Str.repeat("x", 241), url: "https://example.com/a" };
    const valid = { kind: "spec", title: "Valid", url: "https://example.com/b" };
    const altered: Dependencies["catalog"] = {
      ...catalog,
      result: (...input) => {
        const result = catalog.result(...input);
        return result === null
          ? null
          : {
              ...result,
              stage: "act",
              references: [longTitle, valid],
              fix: {
                ...result.fix,
                steps: [
                  { order: 1, action: "Do it.", code_example: "x", language: "klingon" },
                  { order: 2, action: "Do it.", code_example: "x", language: "text" },
                ],
              },
            };
      },
    };
    const robots = checkpointOf(
      build(scan2027(), { texts: catalogTexts, catalog: altered }),
      "ia.robots-txt",
    );
    expect([
      robots?.stage,
      robots?.references,
      Arr.map(robots?.fix.steps ?? [], (step) => step.language),
    ]).toEqual(["act", [{ title: valid.title, url: valid.url }], [null, "text"]]);
  });
});

describe("report 4.0: the access gate", () => {
  it("shows the gate checkpoint", () => {
    const gate = build(scan2027()).access_gate;
    expect([gate.passed, gate.checkpoint?.checkpoint_id]).toEqual([true, "ia.bot-accessibility"]);
  });
});

describe("report 4.0: the panels", () => {
  it("puts the checkpoints of each role in its panel, with its label and note", () => {
    const report = build(withUsage(scan2027(), { "te.2": "found" }));
    expect(
      Arr.map(report.panels, (panel) => [
        panel.id,
        panel.label,
        panel.note,
        Arr.dedupe(Arr.map(panel.checkpoints, (checkpoint) => checkpoint.role)),
      ]),
    ).toEqual([
      [
        "bonus",
        "Emerging practices",
        "Emerging discovery files and protocols. They do not change the score.",
        ["bonus"],
      ],
      [
        "informational",
        "Experimental protocols",
        "Drafts with low adoption. They do not change the score.",
        ["informational"],
      ],
      [
        "hygiene",
        "Web security hygiene",
        "Browser security, not used by agents. It does not change the score.",
        ["hygiene"],
      ],
      [
        "usage_preferences",
        "AI usage preferences",
        "The preferences that the site declares for AI use. They do not change the score.",
        ["usage_preference"],
      ],
    ]);
  });

  it("gives each stored usage preference the status of contract 4.0", () => {
    const report = build(
      withUsage(scan2027(), {
        "te.2": "found",
        "te.6": "partial",
        "te.3": "not_found",
        "te.4": "unknown",
        "te.7": "other",
      }),
    );
    const usage = Arr.findFirst(report.panels, (panel) => panel.id === "usage_preferences");
    expect(
      usage._tag === "Some"
        ? Arr.map(usage.value.checkpoints, (checkpoint) => [
            checkpoint.checkpoint_id,
            checkpoint.status,
            checkpoint.applicable,
          ])
        : [],
    ).toEqual([
      ["ia.training-crawler-blocking", "pass", true],
      ["ia.content-usage", "partial", true],
      ["ia.tdmrep", "skip", false],
      ["ia.ai-txt", "not_measured", true],
    ]);
  });

  it("gives a usage preference no catalog parts", () => {
    const usage = checkpointOf(
      build(withUsage(scan2027(), { "te.2": "found" })),
      "ia.training-crawler-blocking",
    );
    expect(
      usage === undefined
        ? undefined
        : {
            references: usage.references,
            stage: usage.stage,
            strength: usage.strength,
            fix: usage.fix,
            verify: usage.verify,
          },
    ).toEqual({
      references: [],
      stage: "find",
      strength: null,
      fix: { summary: "", steps: [], skill: { name: "", anchor: "ia.training-crawler-blocking" } },
      verify: { command: null, expect: null, rescan: "" },
    });
  });
});
