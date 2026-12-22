/**
 * A scan that the access gate stopped. The scanner read a challenge, block
 * or error page, not the site. Each output of the report must show the
 * access evidence and the one remedy, and nothing that the scanner read
 * behind the gate: no issue, no potential gain, no action plan entry.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { renderMarkdown } from "../src/markdown.ts";
import { ReportV4 } from "../src/next/report-v4.ts";
import { buildGatePrompt, buildPrompt } from "../src/prompt.ts";
import { buildV1 } from "../src/v1.ts";
import { buildV4 } from "../src/v4.ts";
import { isFields } from "../src/values.ts";
import type { Locale } from "../src/routes.ts";
import type { StoredScan } from "../src/stored-scan.ts";
import { builder, catalog } from "./support/builder.ts";
import { gateIds, notMeasurableScan, policyGroups, scan2027 } from "./support/scan-2027.ts";
import { catalogTexts } from "./support/texts.ts";

const decode = Schema.decodeUnknownResult(ReportV4, { onExcessProperty: "error" });

const v4 = (scan: StoredScan, locale: Locale = "en"): ReportV4 =>
  Result.getOrThrow(
    buildV4(builder, { texts: catalogTexts, catalog }, scan, "example.com", { locale }),
  );

const v3 = (scan: StoredScan, locale: Locale = "en") =>
  Result.getOrThrow(builder.buildV3(scan, "example.com", { locale }));

/** The names of the checkpoints behind the gate in the fixture. */
const behindGate = ["1.4", "2.3", "3.1", "5.1"];

/** The checkpoint ids of a 3.2 report, sorted. */
const v3Ids = (
  categories: ReadonlyArray<{ readonly checkpoints: ReadonlyArray<{ readonly id: string }> }>,
) =>
  Arr.flatMap(categories, (category) =>
    Arr.map(category.checkpoints, (checkpoint) => checkpoint.id),
  ).sort();

describe("report contract 4.0 of a not-measurable scan", () => {
  it("carries no issue, no gain and no checkpoint behind the gate", () => {
    const report = v4(notMeasurableScan());
    expect(Result.isSuccess(decode(report))).toBe(true);
    expect(report.outcome).toEqual({ status: "not_measurable", reason: "access_challenge" });
    expect(report.issues).toEqual([]);
    expect(Arr.flatMap(report.categories, (category) => category.checkpoints)).toEqual([]);
    expect(Arr.flatMap(report.panels, (panel) => panel.checkpoints)).toEqual([]);
    expect(Arr.map(report.categories, (category) => category.state)).not.toContain("scored");
  });

  it("carries the blocker and the one remedy as messages with bindings", () => {
    const gate = v4(notMeasurableScan()).access_gate;
    expect(gate.passed).toBe(false);
    expect(gate.checkpoint?.checkpoint_id).toBe("ia.bot-accessibility");
    expect(gate.blocker).toEqual({
      reason: "access_challenge",
      reason_code: "bot_access_challenge",
      http_status: 403,
      message: {
        id: "scanner_the_homepage_answered_the_scanner_with_1558ba29",
        bindings: {},
        text: "The homepage answered the scanner with a bot challenge. The scanner could not read the site, so the site has no score.",
      },
    });
    expect(gate.remedy).toEqual({
      id: "allow_verified_agents",
      message: {
        id: "scanner_let_verified_agents_fetch_your_public_344dd1e4",
        bindings: {},
        text: "Let verified agents fetch your public pages without a CAPTCHA or JavaScript challenge. Keep your rate limits. Then scan the site again.",
      },
    });
  });

  it.each([
    ["bot_access_blocked", 403, "access_blocked", "allow_ai_user_agents"],
    ["page_http_error", 500, "access_error", "serve_homepage"],
    ["page_unreachable", 0, "access_error", "serve_homepage"],
    ["rate_limit_retry_after_invalid", 429, "access_error", "serve_homepage"],
  ] as const)("names the blocker %s and its remedy", (code, status, reason, remedy) => {
    const gate = v4(notMeasurableScan(code, status)).access_gate;
    expect(gate.blocker?.reason).toBe(reason);
    expect(gate.blocker?.reason_code).toBe(code);
    expect(gate.remedy?.id).toBe(remedy);
    expect(gate.blocker?.message.text).not.toMatch(/%\{/u);
  });

  it("gives the robots.txt policy as groups with their agents and paths", () => {
    const policy = v4(notMeasurableScan()).access_gate.robots_policy;
    expect(policy).toEqual({
      robots_txt: "pass",
      ai_crawler_directives: "fail",
      groups: [
        {
          user_agent: "OAI-SearchBot",
          agents: ["OAI-SearchBot"],
          directives: [{ directive: "disallow", path: "/" }],
          truncated: false,
        },
        {
          user_agent: "*",
          agents: ["ChatGPT-User", "Claude-User"],
          directives: [
            { directive: "disallow", path: "/checkout/" },
            { directive: "allow", path: "/" },
          ],
          truncated: false,
        },
      ],
      truncated: false,
    });
  });

  it("drops a stored group that is not a valid policy group", () => {
    const scan = scan2027({
      "1.8": { status: "fail", reason: "bot_access_challenge" },
      "1.2": {
        status: "fail",
        observed: {
          policy_groups: [
            { user_agent: "*", agents: ["*"], rules: ["noindex /"], rule_count: 1 },
            "text",
            { ...policyGroups[0], rule_count: 30 },
          ],
        },
      },
    });
    const policy = v4(scan).access_gate.robots_policy;
    expect(Arr.map(policy?.groups ?? [], (group) => [group.user_agent, group.truncated])).toEqual([
      ["OAI-SearchBot", true],
    ]);
    expect(policy?.truncated).toBe(true);
  });

  it("gives Dutch texts for a Dutch report, also in the fix of the gate", () => {
    const english = v4(notMeasurableScan(), "en");
    const dutch = v4(notMeasurableScan(), "nl");
    expect(dutch.access_gate.blocker?.message.id).toBe(english.access_gate.blocker?.message.id);
    expect(dutch.access_gate.blocker?.message.text).toBe(
      "De homepage gaf de scanner een botcontrole. De scanner kon de site niet lezen, dus de site krijgt geen score.",
    );
    expect(dutch.access_gate.remedy?.message.text).toMatch(/^Laat geverifieerde agents/u);
    const steps = Arr.map(dutch.access_gate.checkpoint?.fix.steps ?? [], (step) => step.action);
    expect(steps).toContain(
      "Wijzig alleen de regel die deze bots blokkeert of een challenge geeft. Houd de rate limits en de andere WAF-regels.",
    );
    expect(dutch.access_gate.checkpoint?.details).toMatch(/^De respons bevat een botcontrole/u);
  });

  it("applies the same rule when a checker failed too (outcome incomplete)", () => {
    const scan = notMeasurableScan();
    const failing: StoredScan = {
      ...scan,
      categories: Arr.map(scan.categories, (category) =>
        category.category === "security"
          ? {
              ...category,
              checkpoints: [
                ...category.checkpoints,
                {
                  checkpoint_id: "5.error",
                  name: "Security error",
                  status: "fail",
                  score: 0,
                  max_score: 0,
                },
              ],
            }
          : category,
      ),
    };
    const report = v4(failing, "nl");
    expect(Result.isSuccess(decode(report))).toBe(true);
    expect(report.outcome.status).toBe("incomplete");
    expect(report.access_gate.passed).toBe(false);
    expect(report.access_gate.blocker?.reason).toBe("access_challenge");
    expect(report.access_gate.robots_policy?.groups).toHaveLength(2);
    expect(report.issues).toEqual([]);
    expect(report.panels).toEqual([]);
    expect(Arr.flatMap(report.categories, (category) => category.checkpoints)).toEqual([]);
    expect(v3(failing).issues).toEqual([]);
    expect(v3Ids(v3(failing).categories)).toEqual(gateIds);
  });

  it("keeps the blocker and remedy empty for a scored scan", () => {
    const gate = v4(scan2027()).access_gate;
    expect([gate.passed, gate.blocker, gate.remedy, gate.robots_policy]).toEqual([
      true,
      null,
      null,
      null,
    ]);
  });

  it("does not serve a stored report with issues behind a failed gate", () => {
    const scan = notMeasurableScan();
    const fresh = v4(scan);
    const stored: ReportV4 = {
      ...fresh,
      issues: [
        {
          checkpoint_id: "ia.high-value-schema",
          legacy_ids: ["2.3"],
          category: "readable_content",
          name: "High-value schema",
          status: "fail",
          priority: "high",
          potential_gain: 15,
          score_impact: null,
          recommendation: null,
          evidence: null,
          references: [],
          stage: "read",
          strength: null,
          fix: { summary: "", steps: [], skill: { name: "", anchor: "ia.high-value-schema" } },
          verify: { command: null, expect: null, rescan: "" },
        },
      ],
    };
    const withSnapshot: StoredScan = {
      ...scan,
      public_snapshot: { version: "1", reports: { en: { "4": stored } } },
    };
    expect(v4(withSnapshot).issues).toEqual([]);
  });
});

/**
 * A site-only scan: the scoring finds no interactive element and no
 * interface on the challenge page, so it calls Interaction and Agent
 * interfaces not applicable. That claim comes from the blocked page.
 */
const siteOnly = (): StoredScan => ({
  ...notMeasurableScan(),
  surface_classification: { surfaces: ["website"] },
  profile_results: { api_tool_readiness: { score: null, grade: null, applicable: false } },
});

describe("the applicability of a not-measurable scan", () => {
  it("makes every 4.0 category and profile unavailable for the gate reason", () => {
    for (const locale of ["en", "nl"] as const) {
      const report = v4(siteOnly(), locale);
      expect(Result.isSuccess(decode(report))).toBe(true);
      expect(
        Arr.map(report.categories, (category) => [
          category.state,
          category.unavailable_reason,
          category.percentage,
          category.grade,
        ]),
      ).toEqual(Arr.map(report.categories, () => ["unavailable", "access_challenge", null, null]));
      expect(Rec.values(report.profiles)).toEqual([
        { score: null, grade: null, state: "unavailable" },
        { score: null, grade: null, state: "unavailable" },
        { score: null, grade: null, state: "unavailable" },
      ]);
      expect(report.surfaces.detected).toBeNull();
    }
  });

  it("gives the ranking projection no applicability claim", () => {
    const projection = Result.getOrThrow(
      builder.canonicalScanProjection(siteOnly(), "example.com"),
    );
    expect(Rec.values(projection.profile_results ?? {})).toEqual([
      { score: null, grade: null, state: "unavailable" },
      { score: null, grade: null, state: "unavailable" },
      { score: null, grade: null, state: "unavailable" },
    ]);
  });

  it("gives the 3.2 view no applicability claim", () => {
    const report = v3(siteOnly());
    expect(
      Arr.map(report.categories, (category) => [
        category.available,
        category.completeness,
        category.percentage,
      ]),
    ).toEqual(Arr.map(report.categories, () => [false, "incomplete", null]));
    for (const profile of Rec.values(report.profiles)) {
      expect(profile).toMatchObject({
        score: null,
        grade: null,
        applicable: null,
        completeness: "incomplete",
      });
    }
    expect(report.surfaces.detected).toBeNull();
    expect(report.score_context.detected_surfaces).toBeNull();
    expect(report.score_context.completeness).toBe("incomplete");
    expect(renderMarkdown(report)).not.toMatch(/not applicable/iu);
  });
});

describe("the other outputs of a not-measurable scan", () => {
  it("gives the 3.2 view only the gate checkpoint and no issue", () => {
    for (const locale of ["en", "nl"] as const) {
      const report = v3(notMeasurableScan(), locale);
      expect(report.issues).toEqual([]);
      expect(v3Ids(report.categories)).toEqual(gateIds);
    }
  });

  it("names the blocker as an access blocker of the 3.2 view", () => {
    expect(v3(notMeasurableScan()).access_blockers).toContainEqual({
      kind: "access_gate",
      provider: "",
      title:
        "The homepage answered the scanner with a bot challenge. The scanner could not read the site, so the site has no score.",
    });
    expect(v3(notMeasurableScan("bot_access_blocked", 403), "nl").access_blockers).toContainEqual({
      kind: "access_gate",
      provider: "",
      title:
        "De homepage gaf de scanner HTTP 403. De site blokkeert geautomatiseerde toegang, dus de site krijgt geen score.",
    });
    expect(Arr.map(v3(scan2027()).access_blockers, (blocker) => blocker.kind)).not.toContain(
      "access_gate",
    );
  });

  it("names the blocker one time when the scan has a stored report", () => {
    const scan: StoredScan = {
      ...notMeasurableScan(),
      waf_info: { detected: true, provider: "Cloudflare" },
    };
    const stored: StoredScan = {
      ...scan,
      public_snapshot: Result.getOrThrow(builder.snapshotBundle(scan, "example.com")),
    };
    for (const locale of ["en", "nl"] as const) {
      const blockers = v3(stored, locale).access_blockers;
      expect(Arr.map(blockers, (blocker) => blocker.kind)).toEqual([
        "bot_protection",
        "access_gate",
      ]);
      expect(blockers).toEqual(v3(scan, locale).access_blockers);
    }
  });

  it("gives API v1 only the gate checkpoint and no issue", () => {
    const report = Result.getOrThrow(
      buildV1(builder, notMeasurableScan(), "example.com", {
        scan_duration_ms: 1000,
        started_at: null,
        completed_at: "2027-01-10T10:00:00.000000Z",
      }),
    );
    expect(report["issues"]).toEqual([]);
    const profiles = report["profiles"];
    expect(isFields(profiles) ? Rec.values(profiles) : []).toEqual([
      { score: null, grade: null, applicable: false, completeness: "incomplete" },
      { score: null, grade: null, applicable: false, completeness: "incomplete" },
      { score: null, grade: null, applicable: false, completeness: "incomplete" },
      { score: null, grade: null, applicable: false, completeness: "incomplete" },
    ]);
    expect(
      Arr.flatMap(report.categories, (category) =>
        Arr.map(category.checkpoints, (checkpoint) => String(checkpoint.id)),
      ).sort(),
    ).toEqual(gateIds);
  });

  it("keeps the checkpoints behind the gate out of the Markdown export", () => {
    const markdown = renderMarkdown(v3(notMeasurableScan()));
    expect(markdown).toContain("No prioritized issues.");
    expect(markdown).not.toMatch(/Potential gain/u);
    for (const id of behindGate) {
      expect(markdown).not.toContain(`### ${id}:`);
    }
    expect(markdown).toContain("1.8");
    expect(markdown).toContain("The homepage answered the scanner with a bot challenge.");
  });

  it("gives the prompt export no action from behind the gate", () => {
    const report = v3(notMeasurableScan());
    for (const selection of ["recommended", "all"] as const) {
      const prompt = buildPrompt(report, selection);
      expect(prompt).toContain("No actionable issues were selected.");
      for (const id of [...behindGate, "1.2"]) {
        expect(prompt).not.toContain(`"${id}"`);
      }
    }
  });

  it("gives the prompt of a failed gate the one remedy and the fix of the gate", () => {
    const prompt = buildGatePrompt(v3(notMeasurableScan()), v4(notMeasurableScan()).access_gate);
    expect(prompt).toContain("Checkpoint 1.8");
    expect(prompt).toContain("Let verified agents fetch your public pages");
    expect(prompt).toContain("The homepage answered the scanner with a bot challenge.");
    expect(prompt).toContain("https://example.com/");
    for (const id of [...behindGate, "1.2"]) {
      expect(prompt).not.toContain(`Checkpoint ${id}`);
    }
  });

  it("gives the ranking projection no score, no grade and no highlight", () => {
    const projection = Result.getOrThrow(
      builder.canonicalScanProjection(notMeasurableScan(), "example.com"),
    );
    expect([projection.overall_score, projection.letter_grade]).toEqual([null, null]);
    expect(projection.headline?.status).toBe("not_measurable");
    expect(
      Arr.flatMap(projection.headline?.categories ?? [], (category) => category.highlights),
    ).toEqual([]);
  });

  it("keeps the 4.0 report of the snapshot bundle free of evidence behind the gate", () => {
    const bundle = Result.getOrThrow(builder.snapshotBundle(notMeasurableScan(), "example.com"));
    for (const locale of ["en", "nl"] as const) {
      const report = Result.getOrThrow(decode(bundle.reports[locale]["4"]));
      expect(report.issues).toEqual([]);
      expect(Arr.flatMap(report.categories, (category) => category.checkpoints)).toEqual([]);
    }
  });
});

describe("the remedy of a homepage that the scanner did not receive", () => {
  const unreachable = (pageFailure: string | undefined): StoredScan =>
    scan2027({
      "1.8": {
        status: "fail",
        reason: "page_unreachable",
        observed:
          pageFailure === undefined
            ? { http_status: 0 }
            : { http_status: 0, page_failure: pageFailure },
        bindings: { limit: "2000000" },
      },
    });

  it("gives the advice of the cause, not an advice to answer with HTTP 200", () => {
    for (const locale of ["en", "nl"] as const) {
      const remedy = v4(unreachable("body_too_large"), locale).access_gate.remedy;
      expect(remedy?.id).toBe("serve_homepage");
      expect(remedy?.message.bindings).toEqual({ limit: "2000000" });
      expect(remedy?.message.text).toContain("2000000");
      expect(remedy?.message.text).not.toContain("HTTP 200");
    }
    const tls = v4(unreachable("tls_error")).access_gate.remedy;
    expect(tls?.message.text).toContain("TLS");
    expect(tls?.message.text).toContain("Then scan the site again.");
    expect(v4(unreachable("tls_error"), "nl").access_gate.remedy?.message.text).toContain(
      "Scan de site daarna opnieuw.",
    );
    expect(Result.isSuccess(decode(v4(unreachable("body_too_large"))))).toBe(true);
  });

  it("names the cause in the blocker", () => {
    const closed = v4(unreachable("connection_closed")).access_gate.blocker;
    expect(closed?.message.text).toContain("complete page");
    const large = v4(unreachable("body_too_large"), "nl").access_gate.blocker;
    expect(large?.message.bindings).toEqual({ limit: "2000000" });
    expect(large?.message.text).toContain("2000000");
    const old = v4(unreachable(undefined)).access_gate.blocker;
    expect(old?.message.text).toContain("did not receive the homepage");
  });

  const wallScan = scan2027({
    "1.8": {
      status: "fail",
      reason: "homepage_interstitial",
      observed: { http_status: 200, page_failure: "interstitial" },
      bindings: { host: "privacy.consent.test" },
    },
  });

  const advice = "Serve the homepage at its own address.";
  const wall: StoredScan = {
    ...wallScan,
    categories: Arr.map(wallScan.categories, (category) => ({
      ...category,
      checkpoints: Arr.map(category.checkpoints, (checkpoint) =>
        checkpoint.checkpoint_id === "1.8" ? { ...checkpoint, recommendation: advice } : checkpoint,
      ),
    })),
  };

  it("gives no advice about a firewall for a page before the site", () => {
    const { checkpoint } = v4(wall).access_gate;
    expect(checkpoint?.fix.steps).toEqual([]);
    expect(checkpoint?.fix.summary).toBe(advice);
    expect(checkpoint?.failure?.expected).toContain("without a redirect");
    expect(v4(wall, "nl").access_gate.checkpoint?.failure?.expected).toBe(
      "De homepage van de site, zonder doorverwijzing naar een andere site",
    );
    for (const [locale, expected] of [
      ["en", "An address on your own site, not on another site"],
      ["nl", "Een adres op je eigen site, niet op een andere site"],
    ] as const) {
      const verify = v4(wall, locale).access_gate.checkpoint?.verify;
      expect(verify?.command).toBe(
        "curl -sSL -o /dev/null -w '%{url_effective}\\n' https://example.com/",
      );
      expect(verify?.expect).toBe(expected);
      expect(verify?.rescan).toContain("ia.bot-accessibility");
    }
    const prompt = buildGatePrompt(v3(wall), v4(wall).access_gate);
    expect(prompt).toContain("privacy.consent.test");
    for (const text of [checkpoint?.fix.summary, prompt, renderMarkdown(v3(wall))]) {
      expect(text).not.toMatch(/WAF|known AI|bot user agent/u);
    }
  });

  it("names the host of a page before the site", () => {
    for (const locale of ["en", "nl"] as const) {
      const { outcome, overall_score, access_gate: gate } = v4(wall, locale);
      expect(outcome).toMatchObject({ status: "not_measurable", reason: "access_error" });
      expect(overall_score).toBeNull();
      expect(gate.blocker?.message.text).toContain("privacy.consent.test");
      expect(gate.remedy?.message.text).toContain("privacy.consent.test");
      expect(gate.remedy?.message.text).not.toContain("HTTP 200");
    }
    const dutch = v4(wall, "nl").access_gate;
    expect(dutch.blocker?.message.text).toContain("De homepage verwijst door");
    expect(dutch.remedy?.message.text).toContain("Scan de site daarna opnieuw.");
    expect(Result.isSuccess(decode(v4(wall)))).toBe(true);
  });

  it("keeps the HTTP 200 advice without a known cause", () => {
    for (const cause of [undefined, "other"]) {
      const remedy = v4(unreachable(cause)).access_gate.remedy;
      expect(remedy?.message.text).toContain("HTTP 200");
    }
  });
});
