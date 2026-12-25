/**
 * The checkpoints of `DiscoveryChecker` that read the scanned page itself:
 * 1.5 (meta robots and X-Robots-Tag), 1.6 (editorial freshness) and 1.8
 * (HTTP bot accessibility).
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { Bindings, Checkpoint } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import type { PageFailure, PageFetchFailure } from "../../fetch-errors.ts";
import type { Headers } from "../../fetcher.ts";
import { flattenEntities, parseJsonLd } from "../../html-metadata.ts";
import { parseDocument } from "../../html/parser.ts";
import { attributeOf, find } from "../../html/query.ts";
import { isIsoDate, isIsoDateTime, isIsoNaiveDateTime } from "../../iso8601.ts";
import { type JsonValue, isJsonArray } from "../../json.ts";
import { generalRobotsDirectives, metaRobotsContents } from "../../page-metadata.ts";
import { indexFrom } from "../../text-scan.ts";
import { detectWaf } from "../../waf.ts";
import { retryAfterEvidence } from "./http-status.ts";
import { jsonObjectOf } from "./text.ts";
import { discoveryPoints } from "./points.ts";
import type { ScanTarget } from "../../checker.ts";
import type { CheckerRules } from "../../checker-rules.ts";

// ── 1.5 Meta robots ───────────────────────────────────────────────────────

const metaWhy =
  "Meta robots tags and X-Robots-Tag headers control per-page indexing. Restrictive directives like noindex or nosnippet can keep your content out of search results and AI answers.";
const metaRefs = [
  {
    title: "Google - Robots meta tag and X-Robots-Tag",
    url: "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag",
  },
  {
    title: "MDN - Robots meta tag",
    url: "https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name#robots",
  },
];
const restrictiveDirectives = ["noindex", "nofollow", "nosnippet", "noai", "noimageai"];

const metaStart = /<meta[\t\n\v\f\r ]/gi;
const nameWord = /name/gi;
const contentWord = /content/gi;
const greaterSign = />/g;
const namePattern = /name[\t\n\v\f\r ]*=[\t\n\v\f\r ]*["']robots["']/iy;
const contentPattern = /content[\t\n\v\f\r ]*=[\t\n\v\f\r ]*["']([^"']+)["']/iy;

interface Span {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/** The matches of a sticky `pattern` at each `word` occurrence that starts in `[from, to)`. */
const occurrences = (
  html: string,
  word: RegExp,
  pattern: RegExp,
  from: number,
  to: number,
): ReadonlyArray<Span> => {
  const spans: Array<Span> = [];
  // Search the words in `[from, to)` only, so a missing word does not scan the rest of the page.
  const region = Str.slice(html, from, to);
  for (let at = indexFrom(word, region, 0); at !== -1; at = indexFrom(word, region, at + 1)) {
    pattern.lastIndex = from + at;
    const match = pattern.exec(html);
    if (match !== null) {
      spans.push({ start: from + at, end: pattern.lastIndex, value: match[1] ?? "" });
    }
  }
  return spans;
};

type MetaMatch = { readonly value: string; readonly end: number } | undefined;

/**
 * `<meta\s+[^>]*name=robots[^>]*content="(...)"[^>]*\/?>` in one tag. The
 * greedy `[^>]*` picks the last content attribute that follows a name
 * attribute. The content value may hold `>`, so the match ends at the first
 * `>` after its closing quote.
 */
const nameThenContent = (html: string, from: number, gt: number): MetaMatch => {
  const contents = occurrences(html, contentWord, contentPattern, from, gt);
  const last = contents[contents.length - 1];
  const names = occurrences(html, nameWord, namePattern, from, gt);
  const end = last === undefined ? -1 : indexFrom(greaterSign, html, last.end);
  return last !== undefined && end !== -1 && Arr.some(names, (name) => name.end <= last.start)
    ? { value: last.value, end: end + 1 }
    : undefined;
};

/**
 * `<meta\s+[^>]*content="(...)"[^>]*name=robots[^>]*\/?>` in one tag. The
 * greedy `[^>]*` picks the last content attribute that a name attribute
 * follows before the next `>`.
 */
/** The `>` after each content value. The values come in order, so one pass finds them all. */
const greaterAfter = (html: string, contents: ReadonlyArray<Span>): ReadonlyArray<number> => {
  const ends: Array<number> = [];
  let greater = -1;
  for (const content of contents) {
    greater = greater >= content.end ? greater : indexFrom(greaterSign, html, content.end);
    ends.push(greater);
  }
  return ends;
};

const contentThenName = (html: string, from: number, gt: number): MetaMatch => {
  const contents = occurrences(html, contentWord, contentPattern, from, gt);
  const ends = greaterAfter(html, contents);
  const last = ends[ends.length - 1] ?? -1;
  const names = last === -1 ? [] : occurrences(html, nameWord, namePattern, from, last);
  // The greedy `[^>]*` picks the last content attribute that a name attribute follows.
  for (let index = contents.length - 1; index >= 0; index -= 1) {
    const content = contents[index];
    const end = ends[index] ?? -1;
    const name = content === undefined ? undefined : firstAtOrAfter(names, content.end);
    if (content !== undefined && name !== undefined && name.start < end) {
      return { value: content.value, end: end + 1 };
    }
  }
  return undefined;
};

/** The first span that starts at or after `position`, by binary search on sorted spans. */
const firstAtOrAfter = (spans: ReadonlyArray<Span>, position: number): Span | undefined => {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((spans[middle]?.start ?? 0) < position) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return spans[low];
};

/** `Regex.scan/2` of one meta pattern: each tag at most once, left to right. */
const scanMeta = (
  html: string,
  matchTag: (html: string, from: number, gt: number) => MetaMatch,
): ReadonlyArray<string> => {
  const values: Array<string> = [];
  let failedGreater = -1;
  let lastGreater = -1;
  let from = 0;
  for (
    let start = indexFrom(metaStart, html, from);
    start !== -1;
    start = indexFrom(metaStart, html, from)
  ) {
    // The first `>` after a later start is the same `>` until the scan passes it.
    const gt = lastGreater >= start + 5 ? lastGreater : indexFrom(greaterSign, html, start + 5);
    lastGreater = gt;
    if (gt === -1) {
      break;
    }
    // A later start before the same `>` sees a shorter tag, so it fails too.
    const match = gt === failedGreater ? undefined : matchTag(html, start + 5, gt);
    if (match === undefined) {
      failedGreater = gt;
      from = start + 1;
    } else {
      values.push(match.value);
      from = match.end;
    }
  }
  return values;
};

const directives = (value: string): ReadonlyArray<string> =>
  Arr.filter(Arr.map(Str.split(value, ","), trim), (directive) => directive !== "");

/** `parse_meta_robots/1`: the directives of both attribute orders, without duplicates. */
const metaRobots = (html: string): ReadonlyArray<string> =>
  Arr.dedupe(
    Arr.flatMap(
      [...scanMeta(html, nameThenContent), ...scanMeta(html, contentThenName)],
      directives,
    ),
  );

/** The robots directives of the page and its headers, under the rule of the version. */
const pageDirectives = (
  html: string,
  header: string,
  rule: CheckerRules["pageMetadata"],
): ReadonlyArray<string> => {
  switch (rule) {
    case "patterns":
      return Arr.dedupe([...metaRobots(html), ...directives(header)]);
    case "document":
      return Arr.dedupe([
        ...Arr.flatMap(metaRobotsContents(html), directives),
        ...generalRobotsDirectives(header),
      ]);
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
};

/** `check_meta_robots/2`: checkpoint 1.5. */
export const checkMetaRobots = (
  html: string,
  headers: Headers,
  rule: CheckerRules["pageMetadata"] = "patterns",
): Checkpoint => {
  const all = pageDirectives(html, headers["x-robots-tag"] ?? "", rule);
  const restrictive = Arr.filter(all, (directive) =>
    Arr.contains(restrictiveDirectives, downcase(directive)),
  );
  const base = {
    id: "1.5",
    name: "Meta robots / X-Robots-Tag",
    max_score: discoveryPoints["1.5"].max,
    why: metaWhy,
    references: metaRefs,
  };
  if (Arr.some(restrictive, (directive) => downcase(directive) === "noindex")) {
    return {
      ...base,
      status: "fail",
      score: 0,
      reason_code: "meta_robots_noindex",
      observed: { directives: all },
      details:
        "Page has noindex directive, preventing AI indexing. Directives found: %{directives}.",
      details_bindings: { directives: Arr.join(all, ", ") },
      recommendation: "Remove the noindex directive to allow AI systems to index this page.",
      code_example:
        '<!-- Replace noindex with index to allow AI indexing -->\n<meta name="robots" content="index, follow">\n\n<!-- Or remove the meta tag entirely (default is index, follow) -->',
    };
  }
  if (restrictive.length > 0) {
    return {
      ...base,
      status: "partial",
      score: discoveryPoints["1.5"].partial,
      reason_code: "meta_robots_restrictive",
      observed: { restrictive, directives: all },
      details:
        "Some restrictive directives found: %{restrictive}. All directives: %{all_directives}.",
      details_bindings: {
        restrictive: Arr.join(restrictive, ", "),
        all_directives: Arr.join(all, ", "),
      },
      recommendation: "Review your robots directives. %{restrictive} may limit AI discoverability.",
      recommendation_bindings: { restrictive: Arr.join(restrictive, ", ") },
      code_example:
        '<!-- Allow full AI access - remove restrictive directives -->\n<meta name="robots" content="index, follow">\n\n<!-- Or use X-Robots-Tag header (e.g., in Nginx): -->\n<!-- add_header X-Robots-Tag "index, follow"; -->',
    };
  }
  return {
    ...base,
    status: "pass",
    score: discoveryPoints["1.5"].max,
    details:
      all.length === 0
        ? "No restrictive meta robots or X-Robots-Tag directives found."
        : "Directives found: %{directives}. No restrictive directives detected.",
    details_bindings: all.length === 0 ? null : { directives: Arr.join(all, ", ") },
    recommendation: null,
    code_example: null,
  };
};

// ── 1.6 Editorial freshness ───────────────────────────────────────────────

const freshnessWhy =
  "Editorial pages can publish machine-readable modification and publication dates. This checkpoint validates those values only after the page is identified as editorial content.";
const freshnessRefs = [
  { title: "Schema.org dateModified property", url: "https://schema.org/dateModified" },
  { title: "Open Graph article:modified_time", url: "https://ogp.me/#type_article" },
];
const freshnessCodeExample = `<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "Article",
  "datePublished": "2026-01-15T09:00:00Z",
  "dateModified": "2026-02-28T14:30:00Z"
}
</script>`;
const editorialTypes = ["Article", "NewsArticle", "BlogPosting"];

const freshnessCheckpoint = (
  status: "pass" | "partial" | "fail" | "skip",
  score: number,
  details: string,
  recommendation: string | null,
  maxScore: number = discoveryPoints["1.6"].max,
): Checkpoint => ({
  id: "1.6",
  name: "Editorial freshness",
  status,
  score,
  max_score: maxScore,
  reason_code:
    status === "partial"
      ? "freshness_modified_date_missing"
      : status === "fail"
        ? "freshness_dates_missing"
        : null,
  observed: {},
  details,
  recommendation,
  why: freshnessWhy,
  code_example: recommendation === null ? null : freshnessCodeExample,
  references: freshnessRefs,
});

type Entity = Readonly<Record<string, JsonValue>>;

/** `List.wrap(Map.get(entity, "@type", []))` holds an editorial type. */
const editorialEntity = (entity: Entity): boolean => {
  const type = Rec.has<string, JsonValue>(entity, "@type") ? entity["@type"] : [];
  const types = isJsonArray(type) ? type : type === null ? [] : [type];
  return Arr.some(
    types,
    (value) => typeof value === "string" && Arr.contains(editorialTypes, value),
  );
};

/** `valid_date?/1`: an ISO 8601 date, date and time, or naive date and time. */
const validDate = (value: string): boolean => {
  const trimmed = trim(value);
  return isIsoDate(trimmed) || isIsoDateTime(trimmed) || isIsoNaiveDateTime(trimmed);
};

/** `check_content_freshness/3`: checkpoint 1.6. */
export const checkContentFreshness = (html: string): Checkpoint => {
  const entities = flattenEntities(parseJsonLd(html));
  const document = parseDocument(html);
  const editorial =
    Arr.some(entities, editorialEntity) ||
    Arr.some(
      attributeOf(document, 'meta[property="og:type"]', "content"),
      (value) => downcase(trim(value)) === "article",
    ) ||
    find(document, "article").length > 0;
  if (!editorial) {
    return freshnessCheckpoint(
      "skip",
      0,
      "This page is not demonstrably editorial, so editorial freshness is not applicable.",
      null,
      0,
    );
  }
  const dates = (jsonKey: string, metaProperty: string): ReadonlyArray<string> => [
    ...Arr.flatMap(entities, (entity) => {
      const value = entity[jsonKey];
      return typeof value === "string" ? [value] : [];
    }),
    ...attributeOf(document, `meta[property="${metaProperty}"]`, "content"),
  ];
  const modified = dates("dateModified", "article:modified_time");
  const published = [
    ...dates("datePublished", "article:published_time"),
    ...attributeOf(document, 'time[itemprop~="datePublished"][datetime]', "datetime"),
  ];
  if (Arr.some(modified, validDate)) {
    return freshnessCheckpoint(
      "pass",
      discoveryPoints["1.6"].max,
      "A valid editorial modification date is available.",
      null,
    );
  }
  if (Arr.some(published, validDate)) {
    return freshnessCheckpoint(
      "partial",
      discoveryPoints["1.6"].partial,
      "A valid publication date is available, but no valid modification date was found.",
      "Add a valid dateModified property or article:modified_time value.",
    );
  }
  return freshnessCheckpoint(
    "fail",
    0,
    "This editorial page has no valid modification or publication date.",
    "Publish a valid ISO 8601 dateModified or datePublished value for this editorial page.",
  );
};

// ── 1.8 HTTP bot accessibility ────────────────────────────────────────────

const botWhy =
  "AI crawlers and agents must be able to fetch your pages via HTTP. If bots are blocked, AI systems cannot index or interact with your content.";
const botRefs = [
  {
    title: "Cloudflare Bot Management documentation",
    url: "https://developers.cloudflare.com/bots/",
  },
  {
    title: "Google crawlers and user agents overview",
    url: "https://developers.google.com/search/docs/crawling-indexing/overview-google-crawlers",
  },
];
const blockedExample = `# Cloudflare WAF - allow known AI crawlers (managed rule skip)
# Dashboard → Security → WAF → Custom Rules → Create rule:
#   Field: User Agent | Operator: contains | Value: GPTBot
#   Then: Skip remaining rules

# Nginx - allow specific AI bot user-agents
map $http_user_agent $is_ai_bot {
  default         0;
  "~*GPTBot"      1;
  "~*ClaudeBot"   1;
  "~*Amazonbot"   1;
}
# Use $is_ai_bot in your rate-limiting or access rules`;

const botBase = {
  id: "1.8",
  name: "HTTP bot accessibility",
  max_score: discoveryPoints["1.8"].max,
  why: botWhy,
  references: botRefs,
};

/** The texts of one cause. `blocked` false: the WAF example does not fit. */
interface UnreachableTexts {
  readonly details: string;
  readonly recommendation: string;
  readonly blocked: boolean;
}

/** The texts of an unreachable homepage per cause. */
const unreachableTexts: Readonly<Record<PageFetchFailure, UnreachableTexts>> = {
  body_too_large: {
    details:
      "A response for the homepage (the page or a redirect) is larger than the scanner limit of %{limit} bytes, so the scanner did not read it.",
    recommendation:
      "Make each response for the homepage, redirects included, smaller than %{limit} bytes. Move large inline data, styles and scripts to separate files.",
    blocked: false,
  },
  redirect_downgrade: {
    details:
      "The homepage redirects from HTTPS to HTTP. The scanner does not follow a redirect to an insecure URL.",
    recommendation: "Redirect HTTPS requests to an HTTPS URL.",
    blocked: false,
  },
  redirect_limit: {
    details:
      "The homepage redirects in a loop or too many times, so the scanner did not reach a page.",
    recommendation: "Make the homepage answer after at most a few redirects, without a loop.",
    blocked: false,
  },
  tls_error: {
    details: "The TLS connection to the site failed, so the scanner did not receive the page.",
    recommendation:
      "Check the TLS certificate (valid, not expired, complete chain) and the TLS configuration of the server.",
    blocked: false,
  },
  connection_closed: {
    details: "The server closed the connection before the scanner received the complete page.",
    recommendation:
      "Check that the server sends the complete page, and that the server, CDN or firewall does not close connections from automated clients.",
    blocked: true,
  },
  unreadable_response: {
    details:
      "The server sent a response that the scanner cannot read: an invalid Content-Length, an unsupported content encoding, or a compressed body that does not decode.",
    recommendation:
      "Send a valid Content-Length. The scanner asks for a body without compression (Accept-Encoding: identity), so send the body without a content encoding.",
    blocked: false,
  },
  other: {
    details:
      "The scanner did not receive the page, so the content-based checks have no page to read.",
    recommendation: "Ensure your page returns a successful HTTP status (200) for bot requests.",
    blocked: true,
  },
};

/** The texts of an unreachable page target: the texts that name the homepage name the page. */
const unreachablePageTexts: Readonly<Record<PageFetchFailure, UnreachableTexts>> = {
  ...unreachableTexts,
  body_too_large: {
    details:
      "A response for this page (the page or a redirect) is larger than the scanner limit of %{limit} bytes, so the scanner did not read it.",
    recommendation:
      "Make each response for this page, redirects included, smaller than %{limit} bytes. Move large inline data, styles and scripts to separate files.",
    blocked: false,
  },
  redirect_downgrade: {
    ...unreachableTexts.redirect_downgrade,
    details:
      "This page redirects from HTTPS to HTTP. The scanner does not follow a redirect to an insecure URL.",
  },
  redirect_limit: {
    details:
      "This page redirects in a loop or too many times, so the scanner did not reach a page.",
    recommendation: "Make this page answer after at most a few redirects, without a loop.",
    blocked: false,
  },
};

const unreachableTextsOf: Readonly<
  Record<ScanTarget, Readonly<Record<PageFetchFailure, UnreachableTexts>>>
> = { site: unreachableTexts, page: unreachablePageTexts };

/** 1.8 under the gate rule for a page that the scanner did not receive. */
const unreachablePage = (failure: PageFailure | undefined, target: ScanTarget): Checkpoint => {
  const cause = failure?.cause ?? "other";
  const texts = unreachableTextsOf[target][cause];
  const limit = failure?.bodyLimit ?? null;
  return {
    ...botBase,
    status: "fail",
    score: 0,
    reason_code: "page_unreachable",
    observed: failure === undefined ? { http_status: 0 } : { http_status: 0, page_failure: cause },
    details: texts.details,
    ...(cause === "body_too_large" && limit !== null
      ? {
          details_bindings: { limit: String(limit) },
          recommendation_bindings: { limit: String(limit) },
        }
      : {}),
    recommendation: texts.recommendation,
    code_example: texts.blocked ? blockedExample : null,
  };
};

/** The texts of a page of another site that sends visitors back, per target. */
const interstitialTexts: Readonly<
  Record<ScanTarget, { readonly details: string; readonly recommendation: string }>
> = {
  site: {
    details:
      "The homepage redirects to a page on %{host} that comes before the site, such as a consent or login page. The scanner read that page and not the site.",
    recommendation:
      "Serve the homepage at its own address without a redirect to %{host}. If that page asks for a login, make the homepage public. If it asks for consent, show that step on the homepage itself.",
  },
  page: {
    details:
      "This page redirects to a page on %{host} that comes before it, such as a consent or login page. The scanner read that page and not this page.",
    recommendation:
      "Serve this page at its own address without a redirect to %{host}. If the other page asks for a login, make this page public. If it asks for consent, show that step on this page itself.",
  },
};

/** 1.8 under the gate rule for a redirect to a page of another site that sends visitors back. */
const interstitialPage = (status: number, host: string, target: ScanTarget): Checkpoint => ({
  ...botBase,
  ...interstitialTexts[target],
  status: "fail",
  score: 0,
  reason_code: "homepage_interstitial",
  observed: { http_status: status, page_failure: "interstitial" },
  details_bindings: { host },
  recommendation_bindings: { host },
  code_example: null,
});

/** 1.8 for a page that only the gate rule fails, else `undefined`. */
const gateFailure = (
  status: number,
  failure: PageFailure | undefined,
  target: ScanTarget,
  interstitial: string | undefined,
): Checkpoint | undefined => {
  if (status === 0) {
    return unreachablePage(failure, target);
  }
  return status < 400 && interstitial !== undefined
    ? interstitialPage(status, interstitial, target)
    : undefined;
};

/** `check_bot_http_access/2`. */
const botHttpAccess = (status: number, exampleUrl: string): Checkpoint => {
  const bindings = { status: String(status) };
  if (Number.isInteger(status) && status >= 200 && status <= 299) {
    return {
      ...botBase,
      status: "pass",
      score: discoveryPoints["1.8"].max,
      details: "Page returned HTTP %{status} - accessible to bots.",
      details_bindings: bindings,
      recommendation: null,
      code_example: null,
    };
  }
  if (status === 401 || status === 403) {
    return {
      ...botBase,
      status: "fail",
      score: 0,
      reason_code: "bot_access_blocked",
      observed: { http_status: status },
      details:
        "Page returned HTTP %{status} - the site blocks automated access. All content-based checks below are based on the error page, not the actual content.",
      details_bindings: bindings,
      recommendation:
        "Allow legitimate bot traffic by configuring your WAF/CDN (Cloudflare, Akamai, etc.) to permit known AI user-agents. Blocking all bots prevents AI agents from accessing your content.",
      code_example: blockedExample,
    };
  }
  if (status >= 400) {
    return {
      ...botBase,
      status: "fail",
      score: 0,
      reason_code: "page_http_error",
      observed: { http_status: status },
      details: "Page returned HTTP %{status}.",
      details_bindings: bindings,
      recommendation: "Ensure your page returns a successful HTTP status (200) for bot requests.",
      code_example: `# Verify your page is accessible to bots:\ncurl -A "Mozilla/5.0 (compatible; GPTBot/1.0)" ${exampleUrl}`,
    };
  }
  return {
    ...botBase,
    status: "pass",
    score: discoveryPoints["1.8"].max,
    details: "Page is accessible to bots.",
    recommendation: null,
    code_example: null,
  };
};

/** `attach_throttling/3`: a 429 records the Retry-After evidence. */
const attachThrottling = (checkpoint: Checkpoint, status: number, headers: Headers): Checkpoint => {
  if (status !== 429) {
    return checkpoint;
  }
  const evidence = { ...retryAfterEvidence(headers), http_status: 429 };
  return evidence.retry_after_valid
    ? { ...checkpoint, observed: evidence }
    : {
        ...checkpoint,
        observed: evidence,
        reason_code: "rate_limit_retry_after_invalid",
        details: "An observed HTTP 429 response has no valid Retry-After back-off instruction.",
        recommendation:
          "Include Retry-After with non-negative delay seconds or a valid HTTP date on HTTP 429 responses.",
      };
};

/**
 * `check_bot_access/4`: checkpoint 1.8 before the missing-path evidence.
 * `exampleUrl` is the URL argument of the example command.
 */
export const checkBotAccess = (
  status: number,
  html: string,
  headers: Headers,
  exampleUrl: string,
  rule: CheckerRules["botAccess"] = "elixir",
  failure?: PageFailure,
  target: ScanTarget = "site",
  interstitial?: string,
): Checkpoint => {
  const waf = detectWaf({ status, body: html, headers });
  // A bot challenge has its own advice, so it does not carry the evidence of a page before the site.
  const pageBefore = waf.detected ? undefined : interstitial;
  const gated = rule === "gate" ? gateFailure(status, failure, target, pageBefore) : undefined;
  const checkpoint = attachThrottling(gated ?? botHttpAccess(status, exampleUrl), status, headers);
  if (!waf.detected) {
    return checkpoint;
  }
  return {
    ...checkpoint,
    status: "fail",
    score: 0,
    reason_code: "bot_access_challenge",
    observed: { ...jsonObjectOf(checkpoint.observed), http_status: status, challenge: waf },
    details:
      "The response contains a bot challenge that prevents fetch-only agents from reading the page.",
    recommendation:
      "Allow verified agents to fetch public pages without a CAPTCHA or JavaScript challenge.",
  };
};

/** `attach_authenticity/2`: adds the missing-path result to the bindings of 1.8. */
export const attachAuthenticity = (
  checkpoint: Checkpoint,
  result: string,
  status: string,
): Checkpoint => {
  const bindings: Bindings = checkpoint.details_bindings ?? {};
  return {
    ...checkpoint,
    details_bindings: { ...bindings, missing_path_result: result, missing_path_status: status },
  };
};
