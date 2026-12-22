/** The page report `page-1`: each outcome, the stored numbers, and the bounds of site text. */
import { describe, expect, it } from "@effect/vitest";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { pageReportOpenApi } from "../src/openapi.ts";
import { buildPageReport, type PageReportOptions } from "../src/page/build.ts";
import { PageReport } from "../src/page/page-report.ts";
import { decodeStoredPageScan, type StoredPageScan } from "../src/page/stored-page-scan.ts";
import { hasUnsafeCharacter } from "../src/text.ts";
import { isFields } from "../src/values.ts";
import { catalog, host } from "./support/builder.ts";
import { hostileText } from "./support/hostile-text.ts";
import { pageUrl, storedPage } from "./support/page-scan.ts";
import { catalogTexts } from "./support/texts.ts";

const decode = Schema.decodeUnknownResult(PageReport, { onExcessProperty: "error" });

/** Reads the document, builds the report and checks it against the contract. */
const build = (stored: StoredPageScan, options: Partial<PageReportOptions> = {}): PageReport => {
  const report = buildPageReport(
    { texts: catalogTexts, catalog, host },
    Result.getOrThrow(decodeStoredPageScan(stored)),
    { locale: "en", site: null, score: "shown", ...options },
  );
  return Result.getOrThrow(decode(report));
};

/** The page of the tests loses points in two categories. */
const html = `<!DOCTYPE html><html><head><title>Start with the example</title></head><body><main><h1>Start</h1><h3>Skip</h3><img src="a.png"><p>${Str.repeat(30)("Install the package. ")}</p><button></button></main></body></html>`;

const checkpointsIn = (report: PageReport) =>
  Arr.flatMap([...report.categories, ...report.panels], ({ checkpoints }) => checkpoints);

/** Each string in a JSON value. */
const stringsIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : Arr.isArray(value)
      ? Arr.flatMap(value, stringsIn)
      : isFields(value)
        ? Arr.flatMap(Rec.values(value), stringsIn)
        : [];

/** Each object in a JSON value. */
const objectsIn = (value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Arr.isArray(value)
    ? Arr.flatMap(value, objectsIn)
    : isFields(value)
      ? [value, ...Arr.flatMap(Rec.values(value), objectsIn)]
      : [];

const withScan = (
  stored: StoredPageScan,
  scan: Partial<StoredPageScan["scan"]>,
): StoredPageScan => ({ ...stored, scan: { ...stored.scan, ...scan } });

/** The stored scan with other results for some checkpoints. */
const withResults = (
  stored: StoredPageScan,
  results: Readonly<Record<string, object>>,
): StoredPageScan => ({
  ...stored,
  categories: Arr.map(stored.categories, (category) => ({
    ...category,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
      ...checkpoint,
      ...results[checkpoint.checkpoint_id],
    })),
  })),
});

describe("the report of a scored page", () => {
  it.effect("shows the stored numbers, and derives none of them", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      const report = build(stored);
      expect(report).toMatchObject({
        target: { url: pageUrl, final_url: pageUrl, domain: "example.com", path: "/docs/start" },
        outcome: { status: "scored", reason: null },
        page_score: stored.scan.page_score,
        access_gate: null,
        site: null,
        report_url: `https://isagentready.com/en/scan/example.com/pages/${stored.scan.id}`,
      });
      expect(report.issues[0]?.score_impact?.score_before).toBe(stored.scan.page_score);

      // Numbers that the evidence does not give: the report still shows them.
      const other = build(
        withScan(stored, {
          page_score: 12,
          category_scores: Arr.map(stored.scan.category_scores, (entry) => ({
            ...entry,
            percentage: 34,
          })),
        }),
      );
      expect(other.page_score).toBe(12);
      expect(Arr.map(other.categories, ({ percentage }) => percentage)).toEqual([34, 34, 34]);
      expect(Arr.every(other.issues, ({ score_impact }) => score_impact === null)).toBe(true);
    }),
  );

  it.effect("works without the page score, and then no number of the score is in the report", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      const shown = build(stored);
      const withheld = build(stored, { score: "withheld" });
      expect(withheld.issues.length).toBeGreaterThan(1);
      expect(withheld).toEqual({
        ...shown,
        page_score: null,
        score_bands: null,
        categories: Arr.map(shown.categories, (category) => ({ ...category, percentage: null })),
        issues: expect.any(Array),
      });
      expect(Arr.every(withheld.issues, ({ score_impact }) => score_impact === null)).toBe(true);
      // Without the score, the issues are in the order of their points.
      const gains = Arr.map(withheld.issues, ({ potential_gain }) => potential_gain);
      expect(gains).toEqual(Arr.sort(gains, Order.flip(Order.Number)));
      // A document without a page score gives the same report.
      const { page_score: _score, ...rest } = stored.scan;
      expect(
        build({ ...stored, scan: { ...rest, page_score: null } }, { score: "withheld" }),
      ).toEqual(withheld);
    }),
  );

  it.effect("sorts the issues by their effect on the page score", () =>
    Effect.gen(function* () {
      const deltas = Arr.map(
        build(yield* storedPage({ html })).issues,
        ({ score_impact }) => score_impact?.score_delta ?? -1,
      );
      expect(new Set(deltas).size).toBeGreaterThan(1);
      expect(deltas).toEqual(Arr.sort(deltas, Order.flip(Order.Number)));
    }),
  );

  it.effect("gives no score impact to a pass that lowers the page score", () =>
    Effect.gen(function* () {
      // A pass of 3.1 brings Interaction into the score, and Interaction has a low result here.
      const button = '<button tabindex="1"></button>';
      const person = '{"@type":"Person","name":"A","@id":"https://example.com/a"}';
      const article = `{"@context":"https://schema.org","@type":"Article","@id":"https://example.com/#a","headline":"Test","author":${person},"datePublished":"2026-10-10","image":"https://example.com/a.jpg"}`;
      const page = `<html lang="en"><head><title>Useful example page title</title><script type="application/ld+json">${article}</script></head><body aria-hidden="true"><header></header><nav></nav><main><article><h1><img alt="hello" src="x"></h1></article><form><input type="email">${Str.repeat(8)(button)}</form></main><footer></footer></body></html>`;
      const { issues } = build(yield* storedPage({ html: page }));
      const impact = Arr.map(
        Arr.filter(issues, ({ checkpoint_id }) => checkpoint_id === "ia.server-rendered-content"),
        ({ score_impact }) => score_impact,
      );
      expect(impact).toEqual([null]);
      const deltas = Arr.map(issues, ({ score_impact }) => score_impact?.score_delta ?? 0);
      expect(Math.max(...deltas)).toBeGreaterThan(0);
      expect(deltas).toEqual(Arr.sort(deltas, Order.flip(Order.Number)));
    }),
  );

  it.effect("leaves out a usage preference with an unknown status", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      for (const status of ["constructor", "__proto__", "unknown_status"]) {
        const checks = [{ id: "te.6", name: "Content-Usage", status }];
        const report = build({ ...stored, usage_preferences: { checks } });
        expect(report.panels.at(-1)).toMatchObject({ id: "usage_preferences", checkpoints: [] });
      }
    }),
  );

  it.effect("holds each page checkpoint of the version one time, and no other checkpoint", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      const expected = Arr.flatMap(version202701.checkpoints, ({ role, scope, stableId }) =>
        scope === "page" && role !== "gate" ? [stableId] : [],
      );
      const ids = Arr.map(checkpointsIn(build(stored)), ({ checkpoint_id }) => checkpoint_id);
      expect(Arr.sort(ids, Order.String)).toEqual(Arr.sort(expected, Order.String));
      // An origin checkpoint in the document is no result of the page.
      const [first, ...others] = stored.categories;
      const row = first?.checkpoints[0];
      const extra = {
        ...stored,
        categories: [
          { ...first!, checkpoints: [...first!.checkpoints, { ...row!, checkpoint_id: "1.1" }] },
          ...others,
        ],
      };
      expect(Arr.map(checkpointsIn(build(extra)), ({ checkpoint_id }) => checkpoint_id)).toEqual(
        ids,
      );
    }),
  );

  it.effect.each(["en", "nl"] as const)("has the texts of a page in %s", (locale) =>
    Effect.gen(function* () {
      const failed = Arr.map(
        version202701.checkpoints,
        ({ id }) => [id, id === "1.8" ? {} : { status: "fail", score: 0, max_score: 10 }] as const,
      );
      const stored = withResults(yield* storedPage({ html }), Rec.fromEntries(failed));
      const report = build(stored, { locale });
      const gate = build(yield* storedPage({ html, status: 500 }), { locale });
      const texts = stringsIn([report, gate]);
      expect(Arr.filter(texts, (text) => /home ?page|\{(?:domain|origin)\}/i.test(text))).toEqual(
        [],
      );
      expect(report.categories[0]?.label).toBe(
        locale === "en" ? "Access and discovery" : "Toegang en vindbaarheid",
      );
      expect(report.report_url).toContain(`/${locale}/scan/`);
      expect(gate.access_gate!.checkpoint.fix.steps[0]?.code_example).toMatch(/^User-Agent: /u);
      const expected = Arr.flatMap(
        [...checkpointsIn(report), gate.access_gate!.checkpoint],
        (row) => Arr.fromNullishOr(row.failure?.expected),
      );
      expect(expected).toEqual(
        locale === "en"
          ? [
              "Meaningful text content in the initial HTML response",
              "HTTP 2xx with the content of the page, not a bot challenge",
            ]
          : [
              "Betekenisvolle tekst in het eerste HTML-antwoord",
              "HTTP 2xx met de inhoud van de pagina, geen bot-challenge",
            ],
      );
    }),
  );

  it.effect("gives commands for the page, with the URL as one shell argument", () =>
    Effect.gen(function* () {
      const url = "https://example.com/it's/$&/$(id)/;x";
      const report = build(yield* storedPage({ html }, url));
      const quoted = String.raw`'https://example.com/it'\''s/$&/$(id)/;x'`;
      const verify = (id: string) =>
        Arr.filter(checkpointsIn(report), ({ checkpoint_id }) => checkpoint_id === id)[0]?.verify;
      expect(verify("ia.hsts")).toMatchObject({
        command: `curl -sI ${quoted}`,
        rescan: String.raw`curl -s -X POST https://isagentready.com/api/v2/page-scans -H 'Content-Type: application/json' -d '{"url":"https://example.com/it'\''s/$&/$(id)/;x"}'`,
      });
      expect(verify("ia.ai-crawler-directives")?.command).toBe(
        "curl -sf 'https://example.com/robots.txt'",
      );
    }),
  );

  it.effect.each([
    ["en", "a page of the same site that it links to", "A URL that starts with https://"],
    ["nl", "een pagina van dezelfde site waarnaar zij linkt", "Een URL die met https:// begint"],
  ] as const)("verifies the path and the scheme of the page in %s", ([locale, path, scheme]) =>
    Effect.gen(function* () {
      const report = build(yield* storedPage({ html }, "http://example.com/docs/"), { locale });
      const verify = (id: string) =>
        Arr.filter(checkpointsIn(report), ({ checkpoint_id }) => checkpoint_id === id)[0]?.verify;
      expect(verify("ia.ai-crawler-directives")?.expect).toContain(path);
      expect(verify("ia.https")?.expect).toContain(scheme);
      expect(verify("ia.https")).toMatchObject({
        command: "curl -sSL -o /dev/null -w '%{url_effective}\\n' 'http://example.com/docs/'",
        rescan: expect.stringContaining('{"url":"http://example.com/docs/"}'),
      });
    }),
  );

  it.effect("shows the site scan of the domain as context", () =>
    Effect.gen(function* () {
      const site = {
        domain: "example.com",
        url: "http://example.com/",
        overall_score: 88,
        letter_grade: "B",
        methodology_version: "2027-01",
        scanned_at: "2027-01-09T10:00:00.000000Z",
      } as const;
      expect(build(yield* storedPage({ html }), { site, locale: "nl" }).site).toEqual({
        ...site,
        report_url: "https://isagentready.com/nl/scan/example.com",
      });
    }),
  );
});

describe("the report of a page without a score", () => {
  it.effect.each([
    [{ status: 404 }, "access_error", "check_url", "This page returned HTTP 404. Check the URL."],
    [{ status: 500 }, "access_error", "serve_page", "HTTP 500"],
    [{ status: 403 }, "access_blocked", "allow_ai_user_agents", "HTTP 403"],
    [
      { status: 403, headers: { "cf-mitigated": "challenge" } },
      "access_challenge",
      "allow_verified_agents",
      "bot challenge",
    ],
  ] as const)("shows only the access evidence for %o", ([page, reason, remedy, text]) =>
    Effect.gen(function* () {
      const robots = "User-agent: GPTBot\nDisallow: /docs/";
      const report = build(yield* storedPage({ html, robots, ...page }));
      expect(report.outcome).toEqual({ status: "not_measurable", reason });
      expect(report.access_gate).toMatchObject({
        passed: false,
        checkpoint: { checkpoint_id: "ia.bot-accessibility", scope: "page", status: "fail" },
        blocker: { reason, http_status: page.status },
        remedy: { id: remedy },
        robots_policy: { robots_txt: null },
      });
      expect(report.access_gate?.blocker.message.text).toContain(text);
      expect(report.page_score).toBeNull();
      expect(checkpointsIn(report)).toEqual([]);
      expect(report.issues).toEqual([]);
      expect(Arr.map(report.categories, ({ state }) => state)).toEqual([
        "unavailable",
        "unavailable",
        "unavailable",
      ]);
    }),
  );

  it.effect("shows no other evidence when the row of the failed gate is damaged", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html, status: 404 });
      const gateRow = Arr.filter(
        Arr.flatMap(stored.categories, ({ checkpoints }) => checkpoints),
        ({ checkpoint_id }) => checkpoint_id === "1.8",
      )[0]!;
      const passed = { ...gateRow, status: "pass" as const, score: 10, max_score: 10 };
      const [first, ...others] = stored.categories;
      const documents: ReadonlyArray<StoredPageScan> = [
        withResults(stored, { "1.8": { score: 11, max_score: 10 } }),
        {
          ...stored,
          categories: [{ ...first!, checkpoints: [...first!.checkpoints, passed] }, ...others],
        },
        withScan(stored, { outcome: { status: "incomplete", reason: "checker_failed" } }),
      ];
      const intact = build(stored);
      expect(intact.access_gate?.checkpoint.status).toBe("fail");
      for (const document of documents) {
        expect(build(document)).toEqual({ ...intact, outcome: document.scan.outcome });
      }
    }),
  );

  it.effect("names the cause of a page that the scanner did not receive", () =>
    Effect.gen(function* () {
      const failed = (observed: object, bindings: object = {}) =>
        Effect.map(
          storedPage({ html, status: 500 }),
          (stored) =>
            build(
              withResults(stored, {
                "1.8": { reason_code: "page_unreachable", observed, ...bindings },
              }),
            ).access_gate,
        );
      expect((yield* failed({ http_status: 0 }))?.blocker.message.text).toBe(
        "The scanner did not receive this page, so the page has no result.",
      );
      const large = yield* failed(
        { http_status: 0, page_failure: "body_too_large" },
        { details_bindings: { limit: "500" } },
      );
      expect(large?.blocker.message.text).toContain("larger than the scanner limit of 500 bytes");
      expect(large?.remedy).toMatchObject({
        id: "serve_page",
        message: { bindings: { limit: "500" } },
      });
      // A limit that is no count of bytes does not reach the report.
      for (const limit of [undefined, 500, "", "-1", `\u202e${hostileText.long}`]) {
        const gate = yield* failed(
          { http_status: 0, page_failure: "body_too_large" },
          { details_bindings: { limit }, recommendation_bindings: undefined },
        );
        expect(gate?.blocker.message.text).toBe(
          "The scanner did not receive this page, so the page has no result.",
        );
        expect(gate?.remedy.message.bindings).toEqual({});
        expect(gate?.checkpoint).toMatchObject({
          details: gate?.blocker.message.text,
          recommendation: gate?.remedy.message.text,
        });
        expect(Arr.filter(stringsIn(gate), Str.includes("%{limit}"))).toEqual([]);
      }
    }),
  );

  it.effect("names the host of a page that comes before the scanned page", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html, status: 500 });
      const wall = (host: unknown, others: object = {}, locale: "en" | "nl" = "en") =>
        build(
          withResults(stored, {
            "1.8": {
              reason_code: "homepage_interstitial",
              observed: { http_status: 200, page_failure: "interstitial" },
              details: "This page redirects to %{host}.",
              recommendation: "Serve this page without a redirect to %{host}.",
              details_bindings: { host },
              recommendation_bindings: { host },
              ...others,
            },
          }),
          { locale },
        );
      const report = wall("login.host.test");
      const gate = report.access_gate;
      expect(report.outcome).toMatchObject({ status: "not_measurable", reason: "access_error" });
      expect(gate?.blocker.message.text).toContain("redirects to a page on login.host.test");
      expect(gate?.remedy.message.text).toContain("without a redirect to login.host.test");
      expect(gate?.remedy.message.text).toContain("Then scan the page again.");
      expect(gate?.checkpoint.fix).toMatchObject({
        summary: gate?.remedy.message.text,
        steps: [],
      });
      expect(gate?.checkpoint.failure?.expected).toBe(
        "This page, without a redirect to another site",
      );
      const dutch = wall("login.host.test", {}, "nl").access_gate;
      expect(dutch?.remedy.message.text).toContain("Scan de pagina daarna opnieuw.");
      expect(dutch?.checkpoint.failure?.expected).toBe(
        "Deze pagina, zonder doorverwijzing naar een andere site",
      );
      expect(dutch?.checkpoint.verify.command).toMatch(/^curl -sSL .*url_effective.* 'https:/u);
      expect(dutch?.checkpoint.verify.expect).toBe(
        "Een adres op je eigen site, niet op een andere site",
      );
      // One valid host is enough, and the scan can miss the cause.
      for (const others of [
        { details_bindings: { host: "a b" } },
        { observed: { http_status: 200 } },
      ]) {
        const named = wall("login.host.test", others).access_gate;
        expect(named?.blocker.message.text).toContain("login.host.test");
        expect(Arr.filter(stringsIn(named), Str.includes("a b"))).toEqual([]);
      }
    }),
  );

  it.effect("names no host when the stored host is not valid", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html, status: 500 });
      const values = [
        undefined,
        5,
        "",
        "..",
        "a b",
        `\u202e${hostileText.long}`,
        Str.repeat(5_000)("z"),
      ];
      for (const host of values) {
        const gate = build(
          withResults(stored, {
            "1.8": {
              reason_code: "homepage_interstitial",
              observed: { http_status: 200 },
              details: "This page redirects to %{host}.",
              recommendation: "Serve this page without a redirect to %{host}.",
              details_bindings: { host },
              recommendation_bindings: { host },
            },
          }),
        ).access_gate;
        const blocker = "This page redirects to a page that comes before it.";
        const remedy =
          "Serve this page at its own address without a redirect to another site. Then scan the page again.";
        expect(gate?.blocker.message).toMatchObject({ text: blocker, bindings: {} });
        expect(gate?.remedy.message).toMatchObject({ text: remedy, bindings: {} });
        expect(gate?.checkpoint).toMatchObject({
          details: blocker,
          recommendation: remedy,
          fix: { summary: remedy },
        });
        expect(
          Arr.filter(stringsIn(gate), (value) => /%\{host\}|\.\.|a b|zzz|\u202e/u.test(value)),
        ).toEqual([]);
      }
    }),
  );

  it.effect("keeps the measured checkpoints of an incomplete scan", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      const report = build({
        ...withScan(stored, {
          outcome: { status: "incomplete", reason: "checker_failed" },
          page_score: null,
          category_scores: Arr.map(stored.scan.category_scores, (entry) => ({
            ...entry,
            state: "unavailable" as const,
            percentage: null,
            unavailable_reason: "checker_failed" as const,
          })),
        }),
        categories: Arr.map(stored.categories, (category) =>
          category.category === "semantics" ? { ...category, checkpoints: [] } : category,
        ),
      });
      expect(report.outcome).toEqual({ status: "incomplete", reason: "checker_failed" });
      expect(report.page_score).toBeNull();
      expect(report.access_gate).toBeNull();
      expect(Arr.map(report.categories, ({ checkpoints }) => checkpoints.length > 0)).toEqual([
        true,
        true,
        false,
      ]);
      expect(Arr.every(report.issues, ({ score_impact }) => score_impact === null)).toBe(true);
    }),
  );
});

describe("the text of the scanned site", () => {
  it.effect("is bounded, and has no control or bidi character", () =>
    Effect.gen(function* () {
      const text = `${hostileText.markup} ${hostileText.controls} ${hostileText.bidi} ${hostileText.placeholder}\ta\r\nb\nc`;
      const hostile = {
        status: "fail",
        score: 0,
        max_score: 10,
        name: `${text}${hostileText.long}`,
        details: "Found %{value}.",
        details_bindings: { value: `${text}${hostileText.long}` },
        recommendation: "Fix %{value} and %{list}.",
        recommendation_bindings: { value: text, list: [`${text}${hostileText.long}`] },
        why: `${text}${hostileText.long}`,
        reason_code: hostileText.markup,
      };
      const stored = withResults(yield* storedPage({ html }), { "3.1": hostile, "5.3": hostile });
      const report = build(
        withScan(stored, {
          final_url: `https://user:secret@example.org/${hostileText.bidi}${hostileText.long}?token=1#x`,
        }),
      );
      // The code examples of the catalog have line feeds.
      const strings = Arr.map(stringsIn(report), Str.replaceAll("\n", " "));
      expect(Arr.filter(strings, hasUnsafeCharacter)).toEqual([]);
      expect(Math.max(...Arr.map(strings, Str.length))).toBeLessThanOrEqual(4_001);
      expect(report.target.final_url).toMatch(/^https:\/\/example\.org\/safe%E2%80%AEtxt\.exeA+…$/);
      // A text of the site has no tab and no line feed.
      const siteTexts = Arr.flatMap(checkpointsIn(report), (row) => [
        row.name,
        row.details,
        row.why,
        row.failure?.message,
        row.checkpoint_id === "ia.hsts" || row.checkpoint_id === "ia.server-rendered-content"
          ? row.recommendation
          : null,
      ]);
      const evidence = Arr.map(report.issues, (issue) => issue.evidence);
      expect(Arr.filter(stringsIn([siteTexts, evidence]), hasUnsafeCharacter)).toEqual([]);
      const shown = Arr.filter(
        checkpointsIn(report),
        ({ checkpoint_id }) => checkpoint_id === "ia.server-rendered-content",
      )[0];
      expect(shown?.details).toContain(hostileText.markup);
      expect(shown?.details).toContain(hostileText.placeholder);
      expect(shown?.failure?.reason_code).toBe("unspecified");
      expect(shown?.reason_code).toBeNull();
    }),
  );

  it.effect("is bounded in the robots.txt policy of a failed gate", () =>
    Effect.gen(function* () {
      const text = `${hostileText.bidi}${Str.repeat(50)("\u200b")}${Str.repeat(20)("\u{1f600}")}`;
      const group = {
        user_agent: text,
        agents: [text],
        rules: [`disallow /${text}${Str.repeat(50)("\u{1f600}")}`],
        rule_count: 1,
      };
      const stored = withResults(yield* storedPage({ status: 403 }), {
        "1.2": { observed: { policy_groups: [group] } },
      });
      const policy = build(stored).access_gate?.robots_policy;
      expect(policy?.groups[0]?.directives[0]?.path).toMatch(/^\/safe\\u202Etxt\.exe.*…$/);
      expect(Arr.filter(stringsIn(policy), hasUnsafeCharacter)).toEqual([]);
    }),
  );

  it.effect("shows the tab and the line feed of a title as escapes", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html: "<title>A\tB\nC&#10;D</title><p>Hi</p>" });
      const report = build(withResults(stored, { "3.1": { recommendation: "one\ttwo\nthree" } }));
      const recommendations = Arr.map(checkpointsIn(report), (row) => row.recommendation);
      expect(recommendations).toContain(String.raw`one\u0009two\u000Athree`);
      const title = Arr.filter(checkpointsIn(report), ({ legacy_ids }) =>
        Arr.contains(legacy_ids, "3.12"),
      )[0];
      expect(title?.details).toContain("A");
      expect(title?.details).not.toMatch(/[\t\n]/);
    }),
  );

  it.effect("removes the credentials, the query and the fragment of the final URL", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      for (const final_url of [
        "https://example.com/login?next=/docs/start&token=abc#top",
        "https://user:secret@example.com/login",
        "https:///user:secret@example.com/login?abc",
        "https:\\\\user:secret@example.com\\login",
      ]) {
        const { target } = build(withScan(stored, { final_url }));
        expect(target.final_url, final_url).toBe("https://example.com/login");
      }
    }),
  );
});

describe("decodeStoredPageScan", () => {
  it.effect("refuses a document whose URL is not a normalized page target", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html });
      expect(Result.isSuccess(decodeStoredPageScan(stored))).toBe(true);
      for (const scan of [
        { url: "https://example.org/docs/start" },
        { path: "/other" },
        { path: '/a"b', url: 'https://example.com/a"b' },
        { path: "/a\nb", url: "https://example.com/a\nb" },
        { path: "/a b", url: "https://example.com/a b" },
        { path: "/a?b", url: "https://example.com/a?b" },
        { domain: "example.com;id", url: "https://example.com;id/docs/start" },
        { path: "/a/../b", url: "https://example.com/a/../b" },
        { path: "/%zz", url: "https://example.com/%zz" },
        { path: "/%7e", url: "https://example.com/%7e" },
        { domain: "www.example.com", url: "https://www.example.com/docs/start" },
        { domain: "EXAMPLE.com", url: "https://EXAMPLE.com/docs/start" },
        { domain: "xn--bcher-kva.example", url: "https://xn--bcher-kva.example/docs/start" },
        { final_url: "javascript:alert(1)" },
        { final_url: "https://" },
        { id: "../test#hi\u202e" },
        { completed_at: "2027-02-30T10:00:00Z" },
        { completed_at: hostileText.long },
        { outcome: { status: "not_measurable", reason: "access_error" } },
        { outcome: { status: "not_measurable", reason: null } },
        { outcome: { status: "scored", reason: "not_measured" } },
        { outcome: { status: "incomplete", reason: "access_error" } },
        { methodology_version: "2026-10-30" },
        { status: "running" },
      ]) {
        const result = decodeStoredPageScan({ ...stored, scan: { ...stored.scan, ...scan } });
        expect(Result.isFailure(result), stringsIn(scan)[0]).toBe(true);
      }
    }),
  );
});

describe("decodeStoredPageScan of a failed gate", () => {
  it.effect("refuses a score and the reason of another failure", () =>
    Effect.gen(function* () {
      const stored = yield* storedPage({ html, status: 404 });
      for (const outcome of [
        { status: "scored", reason: null },
        { status: "not_measurable", reason: "access_challenge" },
      ] as const) {
        const document = withScan(stored, { outcome });
        expect(Result.isFailure(decodeStoredPageScan(document)), outcome.status).toBe(true);
      }
    }),
  );
});

describe("pageReportOpenApi", () => {
  it("lists each field of the report as required", () => {
    expect(pageReportOpenApi()["required"]).toEqual(Rec.keys(PageReport.fields));
  });

  it("lists null one time in each nullable enum, and has no null type", () => {
    const enums = Arr.filter(
      objectsIn(pageReportOpenApi()),
      (schema) => schema["nullable"] === true && Arr.isArray(schema["enum"]),
    );
    expect(enums.length).toBeGreaterThan(3);
    for (const schema of enums) {
      const values = Arr.isArray(schema["enum"]) ? schema["enum"] : [];
      expect(Arr.filter(values, (value) => value === null)).toEqual([null]);
    }
    const isNullType = (schema: object) => Reflect.get(schema, "type") === "null";
    expect(Arr.filter(objectsIn(pageReportOpenApi()), isNullType)).toEqual([]);
  });
});
