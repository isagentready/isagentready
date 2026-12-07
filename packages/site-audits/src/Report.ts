/**
 * Port of `Isagentready.SiteAudits.Report`: the grouped site audit report
 * and its portable exports (JSON, Markdown and printable HTML).
 *
 * A page of the report is a compact record of its scan (see `pageRecord`),
 * not the raw scan: a report of 500 pages must fit in the memory of a Worker.
 */
import { checkpointMetadata, isApplicable, scoreRole } from "@isagentready/scanner/methodology";
import { origin } from "@isagentready/scanner/origin";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { Coverage } from "./Crawler.ts";
import type { AuditPage, CategoryRecord, CheckpointRecord } from "./ReportWire.ts";

const disclaimer =
  "Technical readiness checks only. Real agent task success is not measured. This report does not predict AI visibility, citations or revenue. Coverage is limited to discovered public pages within the stated bounds.";

const scoreBasis =
  "Equal-URL mean of audited page headline scores. Not traffic weighted. Unavailable when any attempted page has incomplete evidence.";

/** One grouped repair task: one checkpoint result on one or more pages. */
export interface Finding {
  readonly id: string;
  readonly category: string;
  readonly title: string | null;
  readonly status: string;
  readonly role: "core" | "emerging" | "informational";
  readonly recommendation: string | null;
  readonly why: string | null;
  readonly code_example: string | null;
  readonly references: ReadonlyArray<{ readonly title: string; readonly url: string }>;
  readonly affected_urls: ReadonlyArray<string>;
  readonly details: Readonly<Record<string, string | null>>;
}

export interface AuditReport {
  readonly schema_version: 1;
  readonly methodology_version: string;
  readonly target_url: string;
  readonly requested_url: string;
  readonly audited_at: string;
  readonly coverage: Coverage;
  readonly overall_score: number | null;
  readonly score_basis: string;
  readonly pages: ReadonlyArray<AuditPage>;
  readonly findings: ReadonlyArray<Finding>;
  readonly opportunities: ReadonlyArray<Finding>;
  readonly disclaimer: string;
  readonly infrastructure_probes: ReadonlyArray<string>;
}

/**
 * A page that has no scan: a blocked or failed attempt. `error` is the
 * reason word, for example `robots_excluded`; Elixir showed `inspect/1` of
 * the atom, `:robots_excluded`.
 */
export const failedPage = (
  url: string,
  status: "blocked" | "failed",
  error: string,
): AuditPage => ({
  url,
  status,
  overall_score: null,
  letter_grade: null,
  surfaces: [],
  categories: [],
  error,
});

/** `overall_score/1`: the mean of the page scores, when every page completed with a score. */
const overallScore = (pages: ReadonlyArray<AuditPage>): number | null => {
  if (pages.length === 0) {
    return null;
  }
  const scores = Arr.flatMap(pages, (page) =>
    page.status === "completed" && page.overall_score !== null ? [page.overall_score] : [],
  );
  if (scores.length !== pages.length) {
    return null;
  }
  // `Float.round(mean, 1)` rounds the exact binary value: 72.35 is 72.3499..., so 72.3.
  // `toFixed` rounds the exact value too; `Math.round(x * 10)` does not.
  return Number((Arr.reduce(scores, 0, (sum, score) => sum + score) / pages.length).toFixed(1));
};

/** `interpolate/1`: `%{key}` in a text becomes the binding of `key`. */
const interpolate = (
  value: string | null,
  bindings: Readonly<Record<string, string | number | boolean | null>> | null,
): string | null => {
  if (value === null || bindings === null) {
    return value;
  }
  let result = value;
  for (const [key, binding] of Rec.toEntries(bindings)) {
    result = Str.replaceAll(result, `%{${key}}`, binding === null ? "" : String(binding));
  }
  return result;
};

const roleOf = (checkpoint: CheckpointRecord, version: string): Finding["role"] => {
  const role = checkpoint.score_role ?? scoreRole(checkpoint.id, version) ?? null;
  if (role === "core") {
    return "core";
  }
  return role === "bonus" ? "emerging" : "informational";
};

/** `applicable?/3`. A checkpoint that the methodology does not know is not applicable. */
const applicable = (checkpoint: CheckpointRecord, page: AuditPage, version: string): boolean => {
  const metadata = checkpointMetadata(checkpoint.id, version);
  const surfaces = page.surfaces.length === 0 ? ["website"] : page.surfaces;
  return metadata !== undefined && isApplicable(metadata, surfaces, checkpoint.status);
};

const findingOf = (
  page: AuditPage,
  category: CategoryRecord,
  checkpoint: CheckpointRecord,
  version: string,
): Finding => ({
  id: checkpoint.id,
  category: category.category,
  title: checkpoint.name,
  status: checkpoint.status,
  role: roleOf(checkpoint, version),
  recommendation: interpolate(checkpoint.recommendation, checkpoint.recommendation_bindings),
  why: checkpoint.why,
  code_example: checkpoint.code_example,
  references: checkpoint.references,
  affected_urls: [page.url],
  details: { [page.url]: interpolate(checkpoint.details, checkpoint.details_bindings) },
});

/** `Enum.sort_by` on `{role, status, id, recommendation}`, with `nil` first as Elixir orders terms. */
const findingOrder: Order.Order<Finding> = Order.combineAll([
  Order.mapInput(Order.Number, (finding: Finding) => (finding.role === "core" ? 0 : 1)),
  Order.mapInput(Order.Number, (finding: Finding) => (finding.status === "fail" ? 0 : 1)),
  Order.mapInput(Order.String, (finding: Finding) => finding.id),
  Order.mapInput(
    Order.Tuple([Order.Number, Order.String]),
    (finding: Finding): readonly [number, string] =>
      finding.recommendation === null ? [0, ""] : [1, finding.recommendation],
  ),
]);

/** The failed or partial, applicable checkpoints of the pages, one finding each. */
const pageFindings = (pages: ReadonlyArray<AuditPage>, version: string): ReadonlyArray<Finding> =>
  Arr.flatMap(pages, (page) =>
    Arr.flatMap(page.categories, (category) =>
      Arr.flatMap(category.checkpoints, (checkpoint) =>
        (checkpoint.status === "fail" || checkpoint.status === "partial") &&
        applicable(checkpoint, page, version)
          ? [findingOf(page, category, checkpoint, version)]
          : [],
      ),
    ),
  );

const groupKey = (finding: Finding): string =>
  `${finding.id}\u0000${finding.status}\u0000${finding.recommendation === null ? "\u0001" : `-${finding.recommendation}`}`;

/** One finding with the pages and the evidence of another finding of the same group. */
const merge = (known: Finding, finding: Finding): Finding => ({
  ...known,
  affected_urls: Arr.sort(
    Arr.dedupe([...known.affected_urls, ...finding.affected_urls]),
    Order.String,
  ),
  details: { ...known.details, ...finding.details },
});

/** `group_findings/2`: one task per checkpoint id, status and recommendation. */
const groupFindings = (
  pages: ReadonlyArray<AuditPage>,
  version: string,
): ReadonlyArray<Finding> => {
  const groups = new Map<string, Finding>();
  for (const finding of pageFindings(pages, version)) {
    const key = groupKey(finding);
    const known = groups.get(key);
    groups.set(key, known === undefined ? finding : merge(known, finding));
  }
  return Arr.sort([...groups.values()], findingOrder);
};

/** `build/4`: the report of the audited pages. */
export const buildReport = (input: {
  readonly target: string;
  readonly requested: string;
  readonly pages: ReadonlyArray<AuditPage>;
  readonly coverage: Coverage;
  readonly version: string;
  readonly auditedAt: string;
  readonly infrastructureProbes: ReadonlyArray<string>;
}): AuditReport => {
  const findings = groupFindings(input.pages, input.version);
  return {
    schema_version: 1,
    methodology_version: input.version,
    target_url: input.target,
    requested_url: input.requested,
    audited_at: input.auditedAt,
    coverage: input.coverage,
    overall_score: overallScore(input.pages),
    score_basis: scoreBasis,
    pages: input.pages,
    findings,
    opportunities: Arr.filter(findings, (finding) => finding.role !== "core"),
    disclaimer,
    infrastructure_probes: input.infrastructureProbes,
  };
};

const text = (value: string | number | boolean | null | undefined): string =>
  value === null || value === undefined ? "" : String(value);

/**
 * A spreadsheet reads a cell that starts with `=`, `+`, `-`, `@`, a tab or a
 * carriage return as a formula, also when a person pastes an HTML table or
 * a Markdown list into it. A value from the audited site gets a leading `'`
 * in that case, the OWASP advice against formula injection.
 */
export const formulaSafe = (value: string): string =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;

/** The longest run of backticks in a text. */
const longestTicks = (value: string): number =>
  Arr.reduce(Str.match(/`+/g)(value).pipe(Option.getOrElse(() => [])), 0, (longest, run) =>
    Math.max(longest, run.length),
  );

/**
 * A value from the audited site as an inline code span on one line. Markdown
 * renders no link, no autolink, no emphasis and no HTML inside a code span,
 * and a spreadsheet does not read a cell that starts with a backtick as a
 * formula.
 */
export const markdownCode = (value: string | number | boolean | null | undefined): string => {
  const line = Str.replace(/[\r\n]+/g, " ")(text(value));
  const fence = Str.repeat("`", longestTicks(line) + 1);
  return `${fence} ${line} ${fence}`;
};

/**
 * Text of a finding (a title, a repair text) as inert Markdown on one line:
 * the Markdown control characters, `:` and `.` are escaped, so no link,
 * autolink, emphasis, heading or HTML renders, and no formula starts.
 */
export const markdownText = (value: string | number | boolean | null | undefined): string =>
  Str.replace(
    /[\\`*_[\]()<>!|~{}#:.]/g,
    "\\$&",
  )(formulaSafe(Str.replace(/[\r\n]+/g, " ")(text(value))));

/** A multi-line example as a fenced code block that its own backticks cannot end. */
const markdownBlock = (value: string): string => {
  const fence = Str.repeat("`", Math.max(3, longestTicks(value) + 1));
  return `${fence}\n${value}\n${fence}`;
};

/** `display_score/1`. The site score is a float in Elixir, so it keeps one decimal. */
const displayScore = (score: number | null, decimals: boolean): string => {
  if (score === null) {
    return "Unavailable";
  }
  return `${decimals ? score.toFixed(1) : String(score)}/100`;
};

const markdownFindings = (findings: ReadonlyArray<Finding>): string =>
  Arr.join(
    Arr.map(findings, (finding) =>
      Arr.join(
        [
          `### ${markdownText(finding.id)}: ${markdownText(finding.title)}\n\n`,
          `Status: ${markdownText(finding.status)}. Role: ${finding.role}.\n\n`,
          `${markdownText(finding.recommendation)}\n\n`,
          `${markdownText(finding.why)}\n\n`,
          ...Arr.map(
            finding.affected_urls,
            (url) => `- ${markdownCode(url)}: ${markdownCode(finding.details[url])}\n`,
          ),
          finding.code_example === null
            ? ""
            : `\nExample:\n\n${markdownBlock(finding.code_example)}\n`,
          ...Arr.map(
            finding.references,
            (reference) =>
              `\nReference: ${markdownText(reference.title)} ${markdownCode(reference.url)}\n`,
          ),
          "\n",
        ],
        "",
      ),
    ),
    "",
  );

/** The repair tasks of the stable core. */
const coreFindings = (report: AuditReport): ReadonlyArray<Finding> =>
  Arr.filter(report.findings, (finding) => finding.role === "core");

/** `to_markdown/1`. */
export const toMarkdown = (report: AuditReport): string => {
  const { coverage } = report;
  return Arr.join(
    [
      "# Site readiness audit\n\n",
      `Target: ${markdownCode(report.target_url)}\n\n`,
      `Methodology: ${report.methodology_version}\n\n`,
      `Score: ${displayScore(report.overall_score, true)}\n\n`,
      `${report.score_basis}\n\n`,
      `${report.disclaimer}\n\n`,
      "## Coverage\n\n",
      `Scanned: ${coverage.scanned}. Failed: ${coverage.failed}. Discovered: ${coverage.discovered}. Page limit: ${coverage.limit}.\n\n`,
      ...Arr.map(coverage.reasons, (reason) => `- ${markdownCode(reason)}\n`),
      "\n## Pages\n\n",
      ...Arr.map(
        report.pages,
        (page) =>
          `- ${markdownCode(page.url)}: ${page.status} (${displayScore(page.overall_score, false)})${page.error === null ? "" : `. ${markdownCode(page.error)}`}\n`,
      ),
      "\n## Core repair tasks\n\n",
      markdownFindings(coreFindings(report)),
      "\n## Optional opportunities\n\n",
      markdownFindings(report.opportunities),
    ],
    "",
  );
};

/** `to_json/1`. A report holds only JSON values, so it always encodes. */
export const toJson = (report: AuditReport): Effect.Effect<string> =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(report));

/** `Phoenix.HTML.html_escape/1`: `&` first, so no escape is escaped twice. */
const escape = (value: string | number | boolean | null | undefined): string =>
  Str.replaceAll(
    Str.replaceAll(
      Str.replaceAll(
        Str.replaceAll(Str.replaceAll(text(value), "&", "&amp;"), "<", "&lt;"),
        ">",
        "&gt;",
      ),
      '"',
      "&quot;",
    ),
    "'",
    "&#39;",
  );

/** `safe_link/2`: a link only for an http or https URL. */
const safeLink = (url: string, title: string): string =>
  origin(url) === undefined
    ? `${escape(formulaSafe(title))} ${escape(formulaSafe(url))}`
    : `<a href="${escape(url)}" rel="noreferrer">${escape(formulaSafe(title))}</a>`;

const htmlFindings = (findings: ReadonlyArray<Finding>): string => {
  if (findings.length === 0) {
    return "<p>No repair tasks observed in this section within the audited sample.</p>";
  }
  return Arr.join(
    Arr.map(findings, (finding) =>
      Arr.join(
        [
          `<article><h3>${escape(finding.id)}: ${escape(finding.title)}</h3><p class="status">${escape(finding.status)} · ${escape(finding.role)}</p>`,
          `<h4>Recommended repair</h4><p>${escape(finding.recommendation)}</p>`,
          `<h4>Why this matters</h4><p>${escape(finding.why)}</p>`,
          "<h4>Affected pages and evidence</h4><ul>",
          ...Arr.map(
            finding.affected_urls,
            (url) =>
              `<li>${safeLink(url, url)}<br><span class="evidence">${escape(formulaSafe(text(finding.details[url])))}</span></li>`,
          ),
          "</ul>",
          finding.code_example === null
            ? ""
            : `<h4>Example</h4><pre><code>${escape(finding.code_example)}</code></pre>`,
          "<ul>",
          ...Arr.map(
            finding.references,
            (reference) => `<li>${safeLink(reference.url, reference.title)}</li>`,
          ),
          "</ul></article>",
        ],
        "",
      ),
    ),
    "",
  );
};

const style = `:root{color-scheme:light}*{box-sizing:border-box}body{font:15px/1.6 system-ui,sans-serif;color:#17202a;background:#fff;max-width:960px;margin:48px auto;padding:0 28px}
header{border-bottom:3px solid #243c64;padding-bottom:24px;margin-bottom:28px}h1{font-size:32px;line-height:1.15;letter-spacing:-.03em}h2{font-size:23px;margin-top:36px}h3{font-size:18px}a{color:#243c64;overflow-wrap:anywhere}
.eyebrow{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#52647b}.score{font-size:26px;font-weight:700}.muted{color:#52647b}.notice{background:#f1f4f8;border-left:4px solid #243c64;padding:16px}
dl{display:flex;flex-wrap:wrap;gap:18px}dl div{min-width:90px}dt{color:#52647b;font-size:12px}dd{font-size:22px;font-weight:700;margin:0}table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;vertical-align:top;padding:10px 8px;border-bottom:1px solid #d9e0e9}td:first-child{overflow-wrap:anywhere;max-width:430px}
article{border:1px solid #d9e0e9;border-radius:8px;padding:20px;margin:20px 0}article h3{margin-top:0}article ul{padding-left:20px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f4f8;padding:14px;font-size:12px}.status{font-size:12px;font-weight:600;text-transform:uppercase}.evidence{color:#52647b}footer{border-top:1px solid #d9e0e9;margin-top:36px;padding-top:16px;font-size:12px}
@media print{body{max-width:none;margin:0;padding:0;font-size:11px}h1{font-size:25px}h2{font-size:18px}h3{font-size:14px}article{break-inside:avoid}thead{display:table-header-group}tr{break-inside:avoid}a{color:inherit}pre{font-size:10px}}`;

const coverageFields: ReadonlyArray<readonly [keyof Coverage, string]> = [
  ["scanned", "Scanned"],
  ["failed", "Failed"],
  ["blocked", "Blocked"],
  ["discovered", "Discovered"],
  ["limit", "Page limit"],
];

/** `to_html/1`: a printable report. Every value from the site is escaped. */
export const toHtml = (report: AuditReport): string => {
  const { coverage } = report;
  return Arr.join(
    [
      `<!doctype html><html lang="en"><head><meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="referrer" content="no-referrer"><title>Site readiness audit</title>\n<style>\n${style}\n</style></head><body><header><p class="eyebrow">Private site report</p>\n<h1>Site readiness audit</h1><p>\n`,
      safeLink(report.target_url, report.target_url),
      `</p><p class="muted">Audited ${escape(report.audited_at)} · Methodology ${escape(report.methodology_version)}</p>`,
      `<p class="score">${escape(displayScore(report.overall_score, true))}</p><p>${escape(report.score_basis)}</p></header>`,
      `<aside class="notice">${escape(report.disclaimer)}</aside>`,
      "<section><h2>Coverage and limitations</h2><dl>",
      ...Arr.map(
        coverageFields,
        ([key, label]) =>
          `<div><dt>${label}</dt><dd>${escape(text(coverage[key] === undefined ? 0 : String(coverage[key])))}</dd></div>`,
      ),
      `</dl><p>${escape(coverage.scope)}</p>`,
      coverage.truncated
        ? '<p class="notice">A crawl limit was reached. Additional pages may exist outside this report.</p>'
        : "",
      "<ul>",
      ...Arr.map(coverage.reasons, (reason) => `<li>${escape(reason)}</li>`),
      "</ul></section>",
      '<section><h2>Audited pages</h2><table><thead><tr><th scope="col">URL</th><th scope="col">Status</th><th scope="col">Score</th><th scope="col">Evidence limitation</th></tr></thead><tbody>',
      ...Arr.map(
        report.pages,
        (page) =>
          `<tr><td>${safeLink(page.url, page.url)}</td><td>${escape(page.status)}</td><td>${escape(displayScore(page.overall_score, false))}</td><td>${escape(formulaSafe(text(page.error)))}</td></tr>`,
      ),
      "</tbody></table></section><section><h2>Core repair tasks</h2>",
      htmlFindings(coreFindings(report)),
      "</section><section><h2>Optional opportunities</h2><p>Emerging and informational checks do not lower the stable core headline score.</p>",
      htmlFindings(report.opportunities),
      `</section><footer><p>Private report. Customer URLs are not published in rankings.</p><p>${escape(report.disclaimer)}</p></footer></body></html>`,
    ],
    "",
  );
};
