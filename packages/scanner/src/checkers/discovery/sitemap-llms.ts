/**
 * Checkpoints 1.3 (XML sitemap) and 1.4 (llms.txt) of `DiscoveryChecker`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import {
  type CheckerRules,
  notMeasuredCheckpoint,
  type ProbeFault,
  probeFaultOf,
} from "../../checker-rules.ts";
import type { Checkpoint } from "../../checkpoint.ts";
import { downcase, trim } from "../../elixir.ts";
import type { Fetcher, TextResult } from "../../fetcher.ts";
import { sameOrigin } from "../../origin.ts";
import {
  type SitemapEvidence,
  type SitemapReason,
  isTooLarge,
  isUnreadSitemap,
  verifyLlmsLinks,
  verifySitemapResponse,
} from "../../response-authenticity.ts";
import { isWebPage } from "../../sitemap-reading.ts";
import { type Fetched, guardedText } from "./fetch.ts";
import {
  type PlainText,
  sitemapEntryTexts,
  sitemapReasonTexts,
  unreadSitemapTexts,
} from "./plain-texts.ts";
import { foreignSitemapUrls, robotsBody, robotsSitemapUrls, sitemapUrls } from "./robots.ts";
import { hasMarkdownLink } from "./text.ts";
import { discoveryPoints } from "./points.ts";

// ── 1.3 XML sitemap ───────────────────────────────────────────────────────

const sitemapWhy =
  "Sitemaps help AI crawlers discover all your pages efficiently. Without one, crawlers may miss important content or waste time discovering your site structure.";
const sitemapRefs = [
  { title: "Sitemaps XML protocol specification", url: "https://www.sitemaps.org/protocol.html" },
  {
    title: "Google - Build and submit a sitemap",
    url: "https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap",
  },
];

const sitemapCodeExample = (domain: string): string => `<!-- /sitemap.xml -->
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://${domain}/</loc>
    <lastmod>2025-01-15</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://${domain}/about</loc>
    <lastmod>2025-01-10</lastmod>
  </url>
</urlset>

# Add to /robots.txt:
Sitemap: https://${domain}/sitemap.xml`;

const structuralReasons: ReadonlyArray<SitemapReason> = [
  "empty_sitemap",
  "invalid_sitemap_root",
  "invalid_xml",
  "unsafe_xml_declaration",
  "sitemap_too_large",
  "sitemap_entry_limit_exceeded",
];

const isStructural = (reasons: ReadonlyArray<SitemapReason>): boolean =>
  Arr.some(reasons, (reason) => Arr.contains(structuralReasons, reason));

type SitemapSearch =
  | { readonly kind: "found"; readonly url: string; readonly evidence: SitemapEvidence }
  | {
      readonly kind: "invalid";
      readonly url: string;
      readonly reasons: ReadonlyArray<SitemapReason>;
    }
  | { readonly kind: "unread"; readonly url: string; readonly cause: UnreadCause }
  | { readonly kind: "fault"; readonly url: string; readonly fault: ProbeFault }
  | { readonly kind: "not_found" };

/** Why the scanner did not read a sitemap that can be valid. */
type UnreadCause = keyof typeof unreadSitemapTexts;

const sitemapBase = {
  id: "1.3",
  name: "XML Sitemap",
  max_score: discoveryPoints["1.3"].max,
  why: sitemapWhy,
  references: sitemapRefs,
};

const foundSitemap = (url: string, evidence: SitemapEvidence, referenced: boolean): Checkpoint => ({
  ...sitemapBase,
  status: referenced ? "pass" : "partial",
  score: referenced ? discoveryPoints["1.3"].max : discoveryPoints["1.3"].partial,
  reason_code: referenced ? null : "sitemap_not_advertised",
  observed: { ...evidence, url, robots_referenced: referenced },
  details: referenced
    ? "Valid XML sitemap found at %{url} and referenced from robots.txt."
    : "Valid XML sitemap found at %{url} through a guessed path, without a robots.txt reference.",
  details_bindings: {
    url,
    sampled_urls: String("sampled_urls" in evidence ? evidence.sampled_urls : 0),
  },
  recommendation: referenced ? null : "Add a Sitemap: directive for this sitemap to robots.txt.",
  code_example: null,
});

/** The texts of an invalid sitemap: per reason, or with the reason codes as Elixir prints them. */
const invalidSitemapTexts = (
  reasons: ReadonlyArray<SitemapReason>,
  texts: CheckerRules["evidenceTexts"],
): PlainText => {
  const [first] = reasons;
  if (texts === "elixir" || first === undefined) {
    return {
      details: "Sitemap found at %{url}, but bounded integrity checks failed: %{reason}.",
      recommendation:
        "Keep sitemap URLs same-origin, use valid lastmod values, and ensure sampled pages return successful responses.",
    };
  }
  return reasons.length === 1 ? sitemapReasonTexts[first] : sitemapEntryTexts;
};

const invalidSitemap = (
  url: string,
  reasons: ReadonlyArray<SitemapReason>,
  domain: string,
  texts: CheckerRules["evidenceTexts"],
): Checkpoint => {
  const structural = isStructural(reasons);
  return {
    ...sitemapBase,
    status: structural ? "fail" : "partial",
    score: structural ? 0 : discoveryPoints["1.3"].partial,
    reason_code: structural ? "sitemap_invalid" : "sitemap_integrity_failed",
    observed: { url, reasons },
    ...invalidSitemapTexts(reasons, texts),
    details_bindings: { url, reason: Arr.join(reasons, ", ") },
    code_example: sitemapCodeExample(domain),
  };
};

/** A limit of the scanner is no fault of the site, so the result is not measured. */
const unreadSitemap = (url: string, cause: UnreadCause): Checkpoint => ({
  ...sitemapBase,
  status: "skip",
  score: 0,
  max_score: 0,
  reason_code: "not_measured_unsupported",
  observed: { url },
  details: unreadSitemapTexts[cause],
  details_bindings: { url },
  recommendation: null,
  code_example: null,
});

const missingSitemap = (checked: ReadonlyArray<string>, domain: string): Checkpoint => ({
  ...sitemapBase,
  status: "fail",
  score: 0,
  reason_code: "sitemap_missing",
  observed: { checked_urls: checked },
  details: "No valid XML sitemap found. Checked: %{checked_urls}.",
  details_bindings: { checked_urls: Arr.join(checked, ", ") },
  recommendation: "Create an XML sitemap and reference it in robots.txt with a Sitemap: directive.",
  code_example: sitemapCodeExample(domain),
});

/**
 * A sitemap with a problem in its entries is better than a file that is no
 * sitemap. A sitemap that the scanner did not read can be valid, so it is
 * better than each invalid one.
 */
const searchRank = (result: SitemapSearch): number => {
  switch (result.kind) {
    case "not_found":
    case "fault":
      return 0;
    case "invalid":
      return isStructural(result.reasons) ? 1 : 2;
    case "unread":
      return 3;
    case "found":
      return 4;
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};

/** The result of a sitemap that failed its checks. `not_found` for a web page at a guessed path. */
const failedCandidate = (
  url: string,
  response: TextResult,
  reasons: ReadonlyArray<SitemapReason>,
  isDeclared: boolean,
  rule: CheckerRules["sitemap"],
): SitemapSearch => {
  if (rule === "protocol" && !isDeclared && isWebPage(response)) {
    return { kind: "not_found" };
  }
  return isUnreadSitemap(reasons, rule)
    ? { kind: "unread", url, cause: "too_large" }
    : { kind: "invalid", url, reasons };
};

/** The result for one URL. `not_found` when it gives no answer to judge. */
const sitemapCandidate = (
  baseUrl: string,
  url: string,
  declared: ReadonlySet<string>,
  rule: CheckerRules["sitemap"],
): Effect.Effect<SitemapSearch, never, Fetcher> =>
  Effect.gen(function* () {
    const response = yield* guardedText(url);
    if (!response.ok) {
      if (rule === "protocol" && isTooLarge(response.error)) {
        return { kind: "unread", url, cause: "too_large" };
      }
      const fault = probeFaultOf(response);
      return fault === undefined ? { kind: "not_found" } : { kind: "fault", url, fault };
    }
    if (response.value.status !== 200) {
      const fault = probeFaultOf(response);
      return fault === undefined ? { kind: "not_found" } : { kind: "fault", url, fault };
    }
    const verified = yield* verifySitemapResponse(baseUrl, url, response.value, rule);
    return verified.ok
      ? { kind: "found", url, evidence: verified.evidence }
      : failedCandidate(url, response.value, verified.reasons, declared.has(url), rule);
  });

/**
 * The `Enum.reduce_while/3` of `check_sitemap/5`: the first verified
 * sitemap, else an invalid one, else none. A fetch failure or a non-200
 * answer keeps the previous result. The rule `elixir` keeps the last invalid
 * sitemap. The rule `protocol` keeps the first of the best ones, and a web
 * page at a path that robots.txt does not name is no sitemap. Under that rule
 * a sitemap above the size limit of the scanner is not read. When every
 * candidate fails with a probe fault, the first faulted candidate decides.
 */
const searchSitemaps = (
  baseUrl: string,
  urls: ReadonlyArray<string>,
  declared: ReadonlySet<string>,
  rule: CheckerRules["sitemap"],
): Effect.Effect<SitemapSearch, never, Fetcher> =>
  Effect.gen(function* () {
    let result: SitemapSearch = { kind: "not_found" };
    let allFaulted = urls.length > 0;
    let firstFault: { readonly url: string; readonly fault: ProbeFault } | undefined = undefined;
    for (const url of urls) {
      const candidate = yield* sitemapCandidate(baseUrl, url, declared, rule);
      if (candidate.kind === "found") {
        return candidate;
      }
      if (candidate.kind === "fault") {
        if (firstFault === undefined) {
          firstFault = { url: candidate.url, fault: candidate.fault };
        }
        continue;
      }
      allFaulted = false;
      const replaces: boolean =
        rule === "elixir"
          ? candidate.kind !== "not_found"
          : searchRank(candidate) > searchRank(result);
      result = replaces ? candidate : result;
    }
    return allFaulted && firstFault !== undefined
      ? { kind: "fault", url: firstFault.url, fault: firstFault.fault }
      : result;
  });

/**
 * The result when robots.txt names a sitemap on another origin, which the
 * scanner does not read. That sitemap can be valid, so a missing file or a file
 * that is no sitemap on this origin is no fault. A sitemap of this origin with
 * a problem in its entries keeps its result.
 */
const withForeign = (result: SitemapSearch, url: string): SitemapSearch => {
  const noSitemap =
    result.kind === "not_found" || (result.kind === "invalid" && isStructural(result.reasons));
  return noSitemap ? { kind: "unread", url, cause: "other_origin" } : result;
};

const sitemapCheckpoint = (
  result: SitemapSearch,
  urls: ReadonlyArray<string>,
  declared: ReadonlySet<string>,
  domain: string,
  texts: CheckerRules["evidenceTexts"],
  probeTimeout: CheckerRules["probeTimeout"],
): Checkpoint => {
  switch (result.kind) {
    case "found":
      return foundSitemap(result.url, result.evidence, declared.has(result.url));
    case "invalid":
      return invalidSitemap(result.url, result.reasons, domain, texts);
    case "unread":
      return unreadSitemap(result.url, result.cause);
    case "fault":
      return notMeasuredCheckpoint({ probeTimeout }, missingSitemap(urls, domain), result.fault);
    case "not_found":
      return missingSitemap(urls, domain);
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};

/** `check_sitemap/5`: checkpoint 1.3 on the origin of the final home page URL. */
export const checkSitemap = (
  baseUrl: string,
  requestedBaseUrl: string,
  requestedRobotsBody: string | null,
  domain: string,
  texts: CheckerRules["evidenceTexts"] = "elixir",
  rule: CheckerRules["sitemap"] = "elixir",
  probeTimeout: CheckerRules["probeTimeout"] = "fail",
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const body = sameOrigin(baseUrl, requestedBaseUrl)
      ? requestedRobotsBody
      : (robotsBody(yield* guardedText(`${baseUrl}/robots.txt`)) ?? requestedRobotsBody);
    const urls = sitemapUrls(baseUrl, body, rule);
    const declared = new Set(robotsSitemapUrls(baseUrl, body, rule));
    const found = yield* searchSitemaps(baseUrl, urls, declared, rule);
    const [foreign] = rule === "protocol" ? foreignSitemapUrls(baseUrl, body) : [];
    const result = foreign === undefined ? found : withForeign(found, foreign);
    return sitemapCheckpoint(result, urls, declared, domain, texts, probeTimeout);
  });

// ── 1.4 llms.txt ──────────────────────────────────────────────────────────

// The Gettext msgid holds U+2014. The code builds it from its code point.
const dash = String.fromCodePoint(0x2014);
const llmsWhy = `llms.txt provides a curated entry point for AI agents ${dash} coding assistants, browsing agents, and task automation tools that fetch specific pages to complete tasks. Unlike crawlers that scrape everything, agents benefit from a structured overview of your most important pages.`;
const llmsRefs = [
  { title: "llms.txt specification", url: "https://llmstxt.org/" },
  {
    title: "llms.txt proposal by Jeremy Howard",
    url: "https://www.answer.ai/posts/2024-09-03-llmstxt.html",
  },
];

const llmsCodeExample = (domain: string): string => `# ${domain}

> ${domain} - your site description here.

## Docs
- [Getting Started](https://${domain}/docs/getting-started)
- [API Reference](https://${domain}/docs/api)

## Updates
- [Blog](https://${domain}/blog)
- [Changelog](https://${domain}/changelog)`;

const textOrMarkdown = (contentType: string): boolean => {
  const lowered = downcase(contentType);
  return Str.includes(lowered, "text/plain") || Str.includes(lowered, "text/markdown");
};

/**
 * `valid_llms_txt?/3`: a same-origin 200 text or Markdown file that starts
 * with a heading and holds a URL or a Markdown link.
 */
export const validLlmsTxt = (
  baseUrl: string,
  requestedUrl: string,
  result: Fetched<TextResult>,
): boolean => {
  if (!result.ok || result.value.status !== 200) {
    return false;
  }
  const { body, content_type: contentType, final_url: finalUrl } = result.value;
  return (
    sameOrigin(baseUrl, finalUrl === "" ? requestedUrl : finalUrl) &&
    textOrMarkdown(contentType) &&
    Str.startsWith(trim(body), "#") &&
    (/https?:\/\//.test(body) || hasMarkdownLink(body))
  );
};

const llmsBase = {
  id: "1.4",
  name: "llms.txt",
  max_score: discoveryPoints["1.4"].max,
  why: llmsWhy,
  references: llmsRefs,
};

type Integrity =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly sampledLinks: number | undefined;
      readonly failedLinks: number;
    };

/** `llms_integrity/3`: samples the Markdown links of the llms.txt body. */
const llmsIntegrity = (
  baseUrl: string,
  result: Fetched<TextResult>,
): Effect.Effect<Integrity, never, Fetcher> => {
  if (!result.ok) {
    return Effect.succeed({ ok: false, sampledLinks: undefined, failedLinks: 0 });
  }
  if (!hasMarkdownLink(result.value.body)) {
    return Effect.succeed({ ok: true });
  }
  return Effect.map(verifyLlmsLinks(baseUrl, result.value.body), (verified): Integrity =>
    verified.ok
      ? { ok: true }
      : {
          ok: false,
          sampledLinks: verified.evidence.sampled_links,
          failedLinks: verified.evidence.failed_links,
        },
  );
};

const llmsPass = (llmsUrl: string, llmsFullUrl: string, hasFull: boolean): Checkpoint => ({
  ...llmsBase,
  status: "pass",
  score: discoveryPoints["1.4"].max,
  ...(hasFull
    ? {
        details: "Valid llms.txt found at %{llms_url} with companion at %{llms_full_url}.",
        details_bindings: { llms_url: llmsUrl, llms_full_url: llmsFullUrl },
        recommendation: null,
      }
    : {
        details: "Valid llms.txt found at %{url}.",
        details_bindings: { url: llmsUrl },
        recommendation:
          "Consider adding /llms-full.txt with expanded content for better LLM context.",
      }),
  code_example: null,
});

const llmsIntegrityFailed = (
  llmsUrl: string,
  integrity: { readonly sampledLinks: number | undefined; readonly failedLinks: number },
): Checkpoint =>
  integrity.sampledLinks === 0
    ? {
        ...llmsBase,
        status: "partial",
        score: discoveryPoints["1.4"].partial,
        reason_code: "llms_txt_no_sampled_links",
        observed: { url: llmsUrl, sampled_links: 0 },
        details:
          "Valid llms.txt found at %{url}, but no eligible same-origin Markdown links were sampled.",
        details_bindings: { url: llmsUrl },
        recommendation:
          "Add Markdown links to pages on the site's canonical host so they can be checked.",
        code_example: null,
      }
    : {
        ...llmsBase,
        status: "partial",
        score: discoveryPoints["1.4"].partial,
        reason_code: "llms_txt_links_failed",
        observed: { url: llmsUrl, failed_links: integrity.failedLinks },
        details:
          "Valid llms.txt found at %{url}, but %{failed_links} sampled same-origin links failed.",
        details_bindings: { url: llmsUrl, failed_links: String(integrity.failedLinks) },
        recommendation:
          "Update declared same-origin Markdown links so each sampled target returns a successful bounded response.",
        code_example: null,
      };

/** `check_llms_txt/3`: checkpoint 1.4. */
export const checkLlmsTxt = (
  baseUrl: string,
  domain: string,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const llmsUrl = `${baseUrl}/llms.txt`;
    const llmsFullUrl = `${baseUrl}/llms-full.txt`;
    const llms = yield* guardedText(llmsUrl);
    const llmsFull = yield* guardedText(llmsFullUrl);
    const hasLlms = validLlmsTxt(baseUrl, llmsUrl, llms);
    const integrity = yield* llmsIntegrity(baseUrl, llms);
    if (hasLlms && !integrity.ok) {
      return llmsIntegrityFailed(llmsUrl, integrity);
    }
    if (hasLlms) {
      return llmsPass(llmsUrl, llmsFullUrl, validLlmsTxt(baseUrl, llmsFullUrl, llmsFull));
    }
    return {
      ...llmsBase,
      status: "fail",
      score: 0,
      reason_code: "llms_txt_missing",
      observed: { url: llmsUrl },
      details: "No valid llms.txt found at /llms.txt.",
      recommendation:
        "Create an /llms.txt file with a markdown heading and relevant URLs to help LLMs understand your site.",
      code_example: llmsCodeExample(domain),
    };
  });
