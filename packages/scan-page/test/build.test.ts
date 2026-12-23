import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import type { StoredCategory, StoredScan } from "@isagentready/report/stored-scan";
import { buildV4 } from "@isagentready/report/v4";
import { buildScanPage, failureKind, siteHeadline } from "../src/build.ts";
import {
  decodeScanPageModel,
  ScanPageModel,
  type ResultView,
  type ScanPage,
} from "../src/model.ts";
import { scanReportView } from "../src/report-v4.ts";
import { boundedText, limits, visibleText } from "../src/text.ts";
import {
  apiScan,
  currentScan,
  hostileScan,
  hostileText,
  olderScan,
  pageInput,
  previousScan,
} from "./fixtures.ts";
import { dependencies } from "./dependencies.ts";

const scanPage = (input: Parameters<typeof buildScanPage>[1]): ScanPage => {
  const page = buildScanPage(dependencies, input);
  // Each page must survive the round trip through the schema that the web app decodes.
  expect(Result.isSuccess(decodeScanPageModel(page))).toBe(true);
  return page.kind === "scan" ? page : expect.unreachable("expected a scan page");
};

/** The first item of a list. An empty list fails the test. */
const firstOf = <A>(items: ReadonlyArray<A>): A => Option.getOrThrow(Arr.head(items));

const resultOf = (page: ScanPage): ResultView => {
  return page.result !== null && "headline" in page.result
    ? page.result
    : expect.unreachable("expected a historical result");
};

describe("buildScanPage", () => {
  it("gives a completed current scan the report headline, five categories and the action plan", () => {
    const page = scanPage(pageInput(currentScan()));
    const result = resultOf(page);
    // The categories keep the order of the report.
    expect(
      Arr.sort(
        Arr.map(result.categories, (category) => category.id),
        Order.String,
      ),
    ).toEqual(["agent_protocols", "discovery", "security", "semantics", "structured_data"]);
    expect(result.core_scoring).toBe(true);
    expect(result.radar).toHaveLength(5);
    expect(result.actions.length).toBeGreaterThan(result.quick_win_count);
    expect(result.quick_win_count).toBe(3);
    // The action plan follows the report order: the largest gain first.
    const gains = Arr.map(result.actions, (action) => action.potential);
    expect(gains).toEqual(Arr.sort(gains, Order.flip(Order.Number)));
    expect(page.badge_available).toBe(true);
    expect(result.training_exposure).toMatchObject({
      active: 1,
      total: 3,
      common_crawl_found: true,
    });
  });

  it("gives the place in the rankings only when the scan has one", () => {
    const position = { rank: 1, total: 5137, median: 46 };
    expect(scanPage(pageInput(currentScan(), { position })).position).toEqual(position);
    expect(scanPage(pageInput(currentScan(), { position: null }))).not.toHaveProperty("position");
  });

  it("gives each profile lens only the categories with checkpoints of that profile", () => {
    const result = resultOf(scanPage(pageInput(currentScan())));
    for (const category of result.categories) {
      const all = category.lenses["all"];
      expect(all?.checkpoint_ids).toHaveLength(category.checkpoints.length);
      for (const [lens, figures] of Rec.toEntries(category.lenses)) {
        if (lens === "all") {
          continue;
        }
        for (const id of figures.checkpoint_ids) {
          const checkpoint = Arr.findFirst(category.checkpoints, (item) => item.id === id);
          expect(Option.getOrNull(checkpoint)?.profiles).toContain(lens);
        }
      }
    }
    const profile = Arr.findFirst(result.profiles, (item) => item.id === "ai_search_visibility");
    expect(Option.getOrNull(profile)?.stored).toMatchObject({ earned: 40, maximum: 50 });
  });

  it("shows no result and no badge for a pending scan, with its queue position", () => {
    const page = scanPage(pageInput(null, { queuePosition: 3 }));
    expect(page.scan.status).toBe("pending");
    expect(page.result).toBeNull();
    expect(page.queue_position).toBe(3);
    expect(page.badge_available).toBe(false);
  });

  it("keeps the stored failure text and classifies it", () => {
    const page = scanPage(
      pageInput(null, {
        scan: {
          id: "11111111-2222-4333-8444-555555555555",
          status: "failed",
          error_message: "Domain not found. Check if the URL is correct.",
          methodology_version: null,
          completed_at: null,
        },
      }),
    );
    expect(page.scan.failure_kind).toBe("not_found");
    expect(failureKind("This site blocks automated access (HTTP 403).")).toBe("blocked");
    expect(failureKind("The scan took too long and was stopped. Try again later.")).toBe("generic");
    expect(failureKind(null)).toBeNull();
  });

  it("reads a scan under an older methodology version under that version", () => {
    const result = resultOf(scanPage(pageInput(olderScan())));
    expect(result.methodology_label).toBe("2026-08-24");
    expect(Arr.map(result.categories, (category) => category.id)).toEqual(["discovery"]);
  });

  it("gives a snapshot no badge", () => {
    const page = scanPage(pageInput(currentScan(), { snapshot: true }));
    expect(page.badge_available).toBe(false);
  });

  it("gives the result no browser evidence: the browser probe is removed", () => {
    const result = resultOf(scanPage(pageInput(currentScan())));
    expect(result).not.toHaveProperty("browser_tasks");
    expect(result).not.toHaveProperty("journey_contradiction");
  });

  it("compares the scan with an earlier scan of the domain", () => {
    const page = scanPage(
      pageInput(currentScan(), { compareTo: previousScan().id, compared: previousScan() }),
    );
    expect(page.compare_to).toBe(previousScan().id);
    expect(page.comparison).toMatchObject({ comparable: true });
    if (page.comparison?.comparable === true) {
      expect(page.comparison.new_issues.length).toBeGreaterThan(0);
      expect(page.comparison.resolved.length).toBeGreaterThan(0);
    }
  });

  it("marks scans of two methodology versions as not comparable", () => {
    const page = scanPage(
      pageInput(currentScan(), { compareTo: olderScan().id, compared: olderScan() }),
    );
    expect(page.comparison).toEqual({ comparable: false, reason: "methodology_changed" });
  });

  it("shows the scores of the stored public snapshot, not a new build from the rows", () => {
    const scan = currentScan();
    const bundle = Result.getOrThrow(dependencies.builder.snapshotBundle(scan, "example.com"));
    const english = bundle.reports.en["3"] ?? expect.unreachable("expected a v3 snapshot");
    const frozen = {
      ...bundle,
      reports: {
        ...bundle.reports,
        en: { ...bundle.reports.en, "3": { ...english, overall_score: 7, letter_grade: "F" } },
      },
    };
    const fresh = resultOf(scanPage(pageInput(scan)));
    const stored = resultOf(scanPage(pageInput({ ...scan, public_snapshot: frozen })));
    expect(fresh.overall_score).not.toBe(7);
    expect(stored.overall_score).toBe(7);
    expect(stored.letter_grade).toBe("F");
  });

  it("shows only the protocol category on the WebMCP audit site", () => {
    const result = resultOf(scanPage(pageInput(currentScan(), { site: "webmcpaudit" })));
    expect(result.audit_mode).toBe(true);
    expect(Arr.map(result.categories, (category) => category.id)).toEqual(["agent_protocols"]);
    expect(result.actions).toEqual([]);
    expect(result.training_exposure).toBeNull();
  });

  it("gives siteHeadline the headline of the page on each site", () => {
    for (const stored of [currentScan(), apiScan(), olderScan()]) {
      for (const site of ["isagentready", "webmcpaudit"] as const) {
        const result = resultOf(scanPage(pageInput(stored, { site })));
        const report = Result.getOrThrow(
          dependencies.builder.buildV3(stored, "example.com", { locale: "en" }),
        );
        expect(siteHeadline(site, stored, report)).toEqual({
          score: result.overall_score,
          grade: result.letter_grade,
        });
      }
    }
  });
});

describe("text from the scanned site", () => {
  const result = resultOf(scanPage(pageInput(hostileScan())));
  const hostileId = hostileScan().categories[0]?.checkpoints[0]?.checkpoint_id;
  const first = Option.getOrNull(
    Arr.findFirst(
      Arr.flatMap(result.categories, (category) => category.checkpoints),
      (checkpoint) => checkpoint.id === hostileId,
    ),
  );

  it("bounds a long value", () => {
    expect(first?.recommendation?.length).toBeLessThanOrEqual(4_001);
    expect(Str.endsWith("…")(first?.recommendation ?? "")).toBe(true);
    expect(result.waf?.provider?.length).toBeLessThanOrEqual(101);
  });

  it("writes control and bidi characters as visible escapes", () => {
    expect(first?.details).toContain("\\u0000");
    expect(first?.details).toContain("\\u202E");
    expect(first?.details).not.toContain("‮");
    expect(first?.why).toBe("safe\\u202Etxt.exe");
  });

  it("fills a binding one time, so a placeholder in a value stays text", () => {
    expect(first?.details).toContain(hostileText.markup);
    expect(first?.details).toContain("%{domain} and %{count}");
  });

  it("keeps a reference with a script URL as data, for the page to refuse as a link", () => {
    expect(Arr.map(first?.references ?? [], (reference) => reference.url)).toContain(
      hostileText.scriptUrl,
    );
  });

  it("keeps line feeds and tabs and bounds by code point", () => {
    expect(visibleText("a\r\nb\tc\rd")).toBe("a\nb\tc\nd");
    expect(boundedText("😀😀😀", 2)).toBe("😀😀…");
  });
});

const evidenceCategories = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

const scan2027 = (
  overrides: Readonly<
    Record<string, { readonly status: "fail" | "partial" | "skip"; readonly reason?: string }>
  > = {},
  surfaces: ReadonlyArray<string> = ["website"],
): StoredScan => ({
  id: "22222222-2222-4222-8222-222222222222",
  status: "completed",
  overall_score: null,
  letter_grade: null,
  methodology_version: "2027-01",
  completed_at: "2027-01-10T10:00:00.000000Z",
  surface_classification: { surfaces },
  categories: Arr.map(evidenceCategories, (name): StoredCategory => ({
    category: name,
    score: 0,
    max_score: 0,
    weight: 0,
    checkpoints: Arr.flatMap(version202701.checkpoints, (rule) => {
      if (rule.evidence !== name) {
        return [];
      }
      const override = overrides[rule.id];
      return [
        {
          checkpoint_id: rule.id,
          name: rule.id,
          status: override?.status ?? "pass",
          score: override === undefined ? 10 : 0,
          max_score: override?.status === "skip" ? 0 : 10,
          reason_code: override?.reason ?? null,
          details: `Details of ${rule.id}.`,
        },
      ];
    }),
  })),
});

/** The comparison of two scans of `2027-01`, each with its failed checks and its rule revision. */
const comparisonOf = (
  before: readonly [failed: ReadonlyArray<string>, revision?: number | undefined],
  after: readonly [failed: ReadonlyArray<string>, revision?: number | undefined],
): ScanPage["comparison"] => {
  const [prior, stored] = Arr.map([before, after], ([failed, revision]) => ({
    ...scan2027(Rec.fromEntries(Arr.map(failed, (id) => [id, { status: "fail" as const }]))),
    ...(revision === undefined ? {} : { rule_revision: revision }),
  }));
  return prior === undefined || stored === undefined
    ? expect.unreachable("expected two scans")
    : scanPage(pageInput(stored, { compareTo: previousScan().id, compared: prior })).comparison;
};

describe("the comparison of two scans with other revisions of the rules", () => {
  // Revision 2 corrects 1.3, 2.7 and the merged check. It does not correct 2.4 and 3.2.
  it("does not count a check with a corrected rule as a new or a resolved issue", () => {
    expect(comparisonOf([["2.7"]], [["1.3"], 2])).toMatchObject({
      comparable: true,
      resolved: [],
      new_issues: [],
      corrected: [{ id: "ia.xml-sitemap" }, { id: "ia.faq-schema" }],
    });
  });

  it("keeps the new and the resolved issues of the other checks", () => {
    expect(comparisonOf([["2.7", "3.2"]], [["2.4"], 2])).toMatchObject({
      resolved: [{ id: "ia.heading-hierarchy" }],
      new_issues: [{ id: "ia.entity-linking" }],
      corrected: [{ id: "ia.faq-schema" }],
    });
  });

  it("finds a merged check by its stable id", () => {
    expect(comparisonOf([[]], [["ia.semantic-structure"], 2])).toMatchObject({
      new_issues: [],
      corrected: [{ id: "ia.semantic-structure" }],
    });
  });

  it.each([
    ["two scans without a revision", undefined, undefined],
    ["two scans with one revision", 2, 2],
  ])("counts each change of %s", (_name, before, after) => {
    const comparison = comparisonOf([["2.7"], before], [["1.3"], after]);
    expect(comparison).toMatchObject({
      resolved: [{ id: "ia.faq-schema" }],
      new_issues: [{ id: "ia.xml-sitemap" }],
    });
    expect(comparison).not.toHaveProperty("corrected");
  });

  it("leaves out a corrected check whose result did not change", () => {
    expect(comparisonOf([["1.3"]], [["1.3"], 2])).not.toHaveProperty("corrected");
  });
});

describe("the score changes in the comparison of two scans", () => {
  const compare = (
    prior: StoredScan,
    stored: StoredScan,
    site: "isagentready" | "webmcpaudit" = "isagentready",
  ) => {
    const input = { site, compareTo: previousScan().id };
    const headline = (scan: StoredScan) => {
      const { result } = scanPage(pageInput(scan, { site }));
      return result !== null && "contract_version" in result
        ? result
        : expect.unreachable("expected a contract 4.0 result");
    };
    const { comparison } = scanPage(pageInput(stored, { ...input, compared: prior }));
    return comparison?.comparable === true
      ? { after: headline(stored), before: headline(prior), comparison }
      : expect.unreachable("expected a comparison");
  };

  it("gives the change of the score and only the categories that changed", () => {
    const failed = scan2027({ "3.2": { status: "fail" } });
    const { after, before, comparison } = compare(failed, scan2027());
    const gained = (after.overall_score ?? 0) - (before.overall_score ?? 0);
    expect(gained).toBeGreaterThan(0);
    expect(comparison.overall_score_delta).toBe(gained);
    const percentage = (view: typeof after) =>
      Option.getOrThrow(Arr.findFirst(view.categories, ({ id }) => id === "readable_content"))
        .percentage ?? 0;
    expect(comparison.category_deltas).toEqual([
      {
        id: "readable_content",
        label: "Readable content",
        delta: percentage(after) - percentage(before),
      },
    ]);
    expect(compare(scan2027(), failed).comparison.overall_score_delta).toBe(-gained);
  });

  it("gives no change of a category that only one of the scans scored", () => {
    const website = scan2027();
    const api = scan2027({}, ["website", "api"]);
    for (const [prior, stored] of [
      [website, api],
      [api, website],
    ] as const) {
      expect(compare(prior, stored).comparison.category_deltas).toEqual([]);
    }
  });

  it("compares the protocol score on the WebMCP audit site", () => {
    const surfaces = ["website", "api"];
    const { after, before, comparison } = compare(
      scan2027({ "1.2": { status: "fail" }, "4.5": { status: "fail" } }, surfaces),
      scan2027({}, surfaces),
      "webmcpaudit",
    );
    const gained = (after.categories[0]?.percentage ?? 0) - (before.categories[0]?.percentage ?? 0);
    expect(gained).toBeGreaterThan(0);
    expect(comparison.overall_score_delta).toBe(gained);
  });

  const blocked = scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } });

  it.each([
    {
      name: "the compared scan has no methodology version",
      compared: { ...scan2027(), methodology_version: null },
      stored: scan2027(),
      reason: "methodology_unavailable",
    },
    {
      name: "the compared scan has another methodology version",
      compared: { ...scan2027(), methodology_version: "2026-10-30" },
      stored: scan2027(),
      reason: "methodology_changed",
    },
    {
      name: "the compared scan has no score",
      compared: blocked,
      stored: scan2027(),
      reason: "score_unavailable",
    },
    {
      name: "the scan of the page has no score",
      compared: scan2027(),
      stored: blocked,
      reason: "score_unavailable",
    },
  ])("gives the reason $reason when $name", ({ compared, reason, stored }) => {
    const page = scanPage(pageInput(stored, { compareTo: previousScan().id, compared }));
    expect(page.comparison).toEqual({ comparable: false, reason });
  });
});

describe("contract 4.0 ScanPageModel", () => {
  it("sends a not-measurable page the gate evidence and nothing behind the gate", () => {
    const stored = scan2027({
      "1.8": { status: "fail", reason: "bot_access_challenge" },
      "1.2": { status: "fail" },
      "2.3": { status: "fail" },
    });
    const model = buildScanPage(dependencies, pageInput(stored, { locale: "nl" }));
    const result = model.kind === "scan" ? model.result : null;
    if (result === null || !("contract_version" in result)) {
      return expect.unreachable("expected a contract 4.0 scan page");
    }
    expect(result.issues).toEqual([]);
    expect(result.panels).toEqual([]);
    expect(Arr.flatMap(result.categories, (category) => category.checkpoints)).toEqual([]);
    expect(result.access_gate.blocker?.reason_code).toBe("bot_access_challenge");
    expect(result.access_gate.checkpoint).toMatchObject({
      status: "fail",
      details: "Details of 1.8.",
    });
    expect(result.access_gate.remedy?.message.text).toMatch(/^Laat geverifieerde agents/u);
    expect(result.access_gate.robots_policy).toEqual({
      robots_txt: "pass",
      ai_crawler_directives: "fail",
      groups: [],
      truncated: false,
    });
    expect(Result.isSuccess(decodeScanPageModel(model))).toBe(true);
  });

  it.each([
    {
      label: "scored",
      stored: scan2027({ "1.2": { status: "fail" } }),
      site: "isagentready" as const,
      expectedOutcome: "scored",
      expectedCategories: [
        "access_discovery",
        "readable_content",
        "interaction",
        "agent_interfaces",
      ],
    },
    {
      label: "incomplete",
      stored: scan2027(
        Rec.fromEntries(
          Arr.flatMap(version202701.checkpoints, (rule) =>
            rule.evidence === "discovery" && rule.id !== "1.8"
              ? [[rule.id, { status: "skip" as const, reason: "not_measured_timeout" }] as const]
              : [],
          ),
        ),
      ),
      site: "isagentready" as const,
      expectedOutcome: "incomplete",
      expectedCategories: [
        "access_discovery",
        "readable_content",
        "interaction",
        "agent_interfaces",
      ],
    },
    {
      label: "not_measurable",
      stored: scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } }),
      site: "isagentready" as const,
      expectedOutcome: "not_measurable",
      expectedCategories: [
        "access_discovery",
        "readable_content",
        "interaction",
        "agent_interfaces",
      ],
    },
    {
      label: "webmcpaudit",
      stored: scan2027({ "4.5": { status: "fail" } }, ["website", "api"]),
      site: "webmcpaudit" as const,
      expectedOutcome: "scored",
      expectedCategories: ["agent_interfaces"],
    },
  ])(
    "decodes the $label output with ScanPageModel",
    ({ stored, site, expectedOutcome, expectedCategories }) => {
      const model = buildScanPage(dependencies, pageInput(stored, { site }));
      expect(Schema.is(ScanPageModel)(model)).toBe(true);
      const decoded = decodeScanPageModel(model);
      expect(Result.isSuccess(decoded)).toBe(true);
      const page = Result.getOrThrow(decoded);
      if (page.kind !== "scan" || page.result === null || !("contract_version" in page.result)) {
        return expect.unreachable("expected a contract 4.0 scan page");
      }
      expect(page.result.outcome.status).toBe(expectedOutcome);
      expect(Arr.map(page.result.categories, (category) => category.id)).toEqual(
        expectedCategories,
      );
    },
  );

  const viewOf = (stored: StoredScan) =>
    scanReportView(
      Result.getOrThrow(
        buildV4(dependencies.builder, dependencies, stored, "example.com", {
          locale: "en",
        }),
      ),
    );

  it("orders the issues by the change of the headline score that the page shows", () => {
    const report = Result.getOrThrow(
      buildV4(
        dependencies.builder,
        dependencies,
        scan2027({
          "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" },
          "1.4": { status: "fail" },
          "2.1": { status: "fail" },
          "2.2": { status: "partial" },
          "3.1": { status: "fail" },
        }),
        "example.com",
        { locale: "en" },
      ),
    );
    // A stored report keeps the order of its build. Reverse it, so the view must sort.
    const view = scanReportView({ ...report, issues: Arr.reverse(report.issues) });
    const deltas = Arr.map(view.issues, (issue) => issue.score_impact?.score_delta ?? 0);
    expect(new Set(deltas).size).toBeGreaterThan(1);
    expect(deltas).toEqual(Arr.sort(deltas, Order.flip(Order.Number)));
    const ids = (issues: ReadonlyArray<{ readonly checkpoint_id: string }>) =>
      Arr.sort(
        Arr.map(issues, (issue) => issue.checkpoint_id),
        Order.String,
      );
    expect(ids(view.issues)).toEqual(ids(report.issues));
  });

  it("sends the gain of each issue, which the web Worker of the release before requires", () => {
    const report = scan2027({
      "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" },
      "1.3": { status: "fail" },
    });
    const { issues } = viewOf(report);
    expect(issues.length).toBeGreaterThan(0);
    // The API Worker goes live first. The web Worker then still refuses a page without this field.
    const PreviousIssues = Schema.Array(Schema.Struct({ potential_gain: Schema.Int }));
    expect(Schema.is(PreviousIssues)(issues)).toBe(true);
  });

  it("groups the categories by journey step and counts the checkpoints of each step", () => {
    const view = viewOf(
      scan2027({ "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" } }),
    );
    expect(Arr.map(view.journey, (step) => [step.step, step.categories])).toEqual([
      ["find", ["access_discovery"]],
      ["read", ["readable_content"]],
      ["act", ["interaction", "agent_interfaces"]],
    ]);
    const find = view.journey[0];
    expect(find?.assessed).toBeGreaterThan(0);
    expect(find?.passed).toBe((find?.assessed ?? 0) - 1);
  });

  it("counts no checkpoint of a category without a score in the journey", () => {
    const view = viewOf(scan2027({ "1.2": { status: "skip", reason: "not_measured_timeout" } }));
    const access = firstOf(view.categories);
    expect(access).toMatchObject({ id: "access_discovery", state: "unavailable" });
    expect(Arr.some(access.checkpoints, ({ status }) => status === "pass")).toBe(true);
    expect(view.journey[0]).toMatchObject({ step: "find", passed: 0, assessed: 0 });
  });

  it("has only the journey step of the protocols on the WebMCP audit site", () => {
    const { result } = scanPage(
      pageInput(scan2027({}, ["website", "api"]), { site: "webmcpaudit" }),
    );
    if (result === null || !("contract_version" in result)) {
      return expect.unreachable("expected a contract 4.0 scan page");
    }
    expect(Arr.map(result.journey, ({ categories, step }) => [step, categories])).toEqual([
      ["act", ["agent_interfaces"]],
    ]);
  });

  it("gives each scored category its share of the score and the points that it loses", () => {
    const view = viewOf(
      scan2027({ "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" } }),
    );
    const scored = Arr.filter(view.categories, (category) => category.state === "scored");
    const shares = Arr.reduce(scored, 0, (sum, category) => sum + (category.share ?? 0));
    expect(shares).toBeCloseTo(100, 6);
    const lost = Arr.reduce(scored, 0, (sum, category) => sum + (category.points_lost ?? 0));
    expect(Math.abs(100 - lost - (view.overall_score ?? 0))).toBeLessThanOrEqual(1);
    for (const category of view.categories) {
      if (category.state !== "scored") {
        expect(category.share).toBeNull();
        expect(category.points_lost).toBeNull();
      }
    }
  });

  it("gives a scan without a headline no share and no lost points", () => {
    const view = viewOf(scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } }));
    expect(view.outcome.status).toBe("not_measurable");
    for (const category of view.categories) {
      expect(category.share).toBeNull();
      expect(category.points_lost).toBeNull();
    }
  });

  it("names the bot protection from the WAF evidence of the scan, and only when it exists", () => {
    const blocked = scan2027({ "1.8": { status: "fail", reason: "bot_access_challenge" } });
    expect(
      viewOf({ ...blocked, waf_info: { detected: true, provider: "DataDome" } }).bot_protection,
    ).toEqual({
      provider: "DataDome",
    });
    expect(viewOf({ ...blocked, waf_info: { detected: true } }).bot_protection).toEqual({
      provider: null,
    });
    expect(
      viewOf({ ...blocked, waf_info: { detected: false, provider: "DataDome" } }).bot_protection,
    ).toBeNull();
    expect(viewOf(blocked).bot_protection).toBeNull();
  });

  it("lists the stable checkpoint ids of each profile for the profile filter", () => {
    const view = viewOf(scan2027());
    expect(view.profile_checkpoints["browser_agent_usability"]).toContain("ia.semantic-structure");
    expect(view.profile_checkpoints["browser_agent_usability"]).toContain("ia.meta-robots");
    expect(view.profile_checkpoints["api_tool_readiness"]).toContain("ia.ai-crawler-directives");
  });

  it("gives every code step of the catalog a kind, so no code block has a plain text title", () => {
    // Every checkpoint fails except the gate, so the report keeps the checkpoints behind it.
    const failing = Rec.fromEntries(
      Arr.flatMap(version202701.checkpoints, (rule) =>
        rule.id === "1.8" ? [] : [[rule.id, { status: "fail" as const }] as const],
      ),
    );
    const view = viewOf(scan2027(failing, ["website", "api", "mcp"]));
    const steps = Arr.flatMap([...view.categories, ...view.panels], (section) =>
      Arr.flatMap(section.checkpoints, (cp) => cp.fix.steps),
    );
    const coded = Arr.filter(steps, (step) => step.code_example !== null);
    expect(coded.length).toBeGreaterThan(0);
    expect(
      Arr.filter(coded, (step) => step.code_kind === "text" || step.code_kind === null),
    ).toEqual([]);
  });

  it("shows the message of a reason code, never the code", () => {
    const view = viewOf(
      scan2027({ "1.2": { status: "fail", reason: "ai_crawlers_all_disallowed" } }),
    );
    const cp = Option.getOrUndefined(
      Arr.findFirst(
        Arr.flatMap(view.categories, (category) => category.checkpoints),
        (checkpoint) => checkpoint.checkpoint_id === "ia.ai-crawler-directives",
      ),
    );
    expect(cp?.reason_code).toBe("ai_crawlers_all_disallowed");
    expect(cp?.reason).toBe("The robots.txt file blocks every AI crawler.");
  });

  it("bounds and neutralizes hostile text across contract 4.0 checkpoint fields", () => {
    const base = Result.getOrThrow(
      buildV4(
        dependencies.builder,
        dependencies,
        scan2027({ "1.2": { status: "fail" } }),
        "example.com",
        { locale: "en" },
      ),
    );
    const firstCategory = firstOf(base.categories);
    const firstCheckpoint = firstOf(firstCategory.checkpoints);
    const hostileReport = {
      ...base,
      categories: [
        {
          ...firstCategory,
          checkpoints: [
            {
              ...firstCheckpoint,
              details: `${hostileText.controls} ${hostileText.bidi} ${hostileText.long}`,
              recommendation: `${hostileText.bidi} ${hostileText.long}`,
              why: hostileText.bidi,
              detail_url: `${hostileText.scriptUrl}${hostileText.bidi}`,
              references: [
                {
                  title: `${hostileText.bidi} ${hostileText.long}`,
                  url: `${hostileText.scriptUrl}${hostileText.controls}`,
                },
                { title: "fine", url: "https://example.org/fine" },
              ],
              fix: {
                ...firstCheckpoint.fix,
                summary: `${hostileText.bidi} ${hostileText.long}`,
                steps: [
                  {
                    order: 1,
                    action: `${hostileText.controls} ${hostileText.long}`,
                    code_example: `${hostileText.bidi} ${hostileText.long}`,
                    language: "text" as const,
                  },
                ],
              },
              verify: {
                command: `${hostileText.controls} ${hostileText.long}`,
                expect: `${hostileText.bidi} ${hostileText.long}`,
                rescan: `${hostileText.bidi} ${hostileText.long}`,
              },
            },
            ...firstCategory.checkpoints.slice(1),
          ],
        },
        ...base.categories.slice(1),
      ],
    };
    const cp = firstOf(firstOf(scanReportView(hostileReport).categories).checkpoints);
    const reference = firstOf(cp.references);
    const step = firstOf(cp.fix.steps);
    // Each field: its text, the limit of its length and the escape that replaces a hostile character.
    const fields: ReadonlyArray<readonly [string | null | undefined, number, string]> = [
      [cp.details, limits.details, "\\u0000"],
      [cp.details, limits.details, "\\u202E"],
      [reference.title, limits.referenceTitle, "\\u202E"],
      [cp.fix.summary, limits.recommendation, "\\u202E"],
      [step.action, limits.details, "\\u0000"],
      [step.code_example, limits.codeExample, "\\u202E"],
      [cp.verify.command, limits.codeExample, "\\u0000"],
      [cp.verify.expect, limits.details, "\\u202E"],
      [cp.verify.rescan, limits.codeExample, "\\u202E"],
    ];
    for (const [text, limit, escape] of fields) {
      expect(text?.length).toBeLessThanOrEqual(limit + 1);
      expect(text).toContain(escape);
    }
    for (const text of [cp.details, reference.title, cp.detail_url]) {
      expect(text).not.toContain("\u202e");
    }
    expect(reference.url).toContain("\\u0000");
    expect(cp.detail_url).toContain("\\u202E");
  });
});
