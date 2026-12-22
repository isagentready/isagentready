/**
 * Checkpoint 2.9: trust anchor pages. Port of
 * `Checkers.StructuredData.TrustPages`.
 *
 * The checkpoint finds the about, contact and privacy pages in the links of
 * the home page, falls back to the conventional paths, fetches each page
 * same-origin and requires at least 500 characters of visible text. A page
 * that redirects to the home page or serves the home page text is a soft 404.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointReference, CheckpointStatus } from "../../checkpoint.ts";
import { reasonCode } from "../../checkpoint.ts";
import { reasonTermCause } from "../../reason-codes.ts";
import { causeMessage } from "../../reason-messages.ts";
import { byteSize, length, slice, trim } from "../../elixir.ts";
import { type FetchError, inspectReason, UnsupportedFetcherOperation } from "../../fetch-errors.ts";
import type { FetcherShape, PageResult } from "../../fetcher.ts";
import { extractBaseUrl, runParallel, visibleText } from "../../helpers.ts";
import type { HtmlElement } from "../../html/parser.ts";
import { getAttribute } from "../../html/query.ts";
import { sameOrigin } from "../../origin.ts";
import { endAnchor } from "../../regex.ts";
import { mergeUri, newUri, uriToString } from "../../uri.ts";
import { trustPages } from "./definitions.ts";
import {
  type CheckerRules,
  elixirCheckerRules,
  probeTimeoutCheckpoint,
} from "../../checker-rules.ts";

type Kind = "about" | "contact" | "privacy";

const { minChars, fetchTimeoutMillis } = trustPages;
const comparisonChars = 2_000;
const maxLinkUrlBytes = 2_048;

// The paths of `@kinds`. Each pattern is a literal alternation with a
// bounded look-ahead, so a match over a path is linear. `$` of PCRE also
// matches before a final newline.
const kinds: ReadonlyArray<{
  readonly kind: Kind;
  readonly pattern: RegExp;
  readonly fallback: string;
}> = [
  {
    kind: "about",
    pattern: new RegExp(
      `/(about|about-us|over-ons|over|company|team|wie-zijn-wij)/?(\\?|#|${endAnchor})`,
      "i",
    ),
    fallback: "/about",
  },
  {
    kind: "contact",
    pattern: new RegExp(`/(contact|contact-us|kontakt|contacto)/?(\\?|#|${endAnchor})`, "i"),
    fallback: "/contact",
  },
  {
    kind: "privacy",
    pattern: new RegExp(
      `/(privacy|privacy-policy|privacy-statement|privacyverklaring|privacybeleid|datenschutz|legal/privacy)/?(\\?|#|${endAnchor})`,
      "i",
    ),
    fallback: "/privacy",
  },
];

// `~r/\A\/?(?:[a-z]{2}(?:-[a-z]{2})?\/?)?\z/i`: a site root or a locale root.
const rootPath = /^\/?(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i;

const why =
  "Agents check about, contact and privacy pages to verify a business is legitimate and to answer contact questions before recommending it. Thin or missing trust pages read as an anonymous site.";

const references: ReadonlyArray<CheckpointReference> = [
  {
    title: "Google Search Quality Rater Guidelines: E-E-A-T and trust",
    url: "https://developers.google.com/search/docs/fundamentals/creating-helpful-content",
  },
  { title: "Schema.org ContactPage", url: "https://schema.org/ContactPage" },
];

const skip = (reason: string): Checkpoint => ({
  id: trustPages.id,
  name: trustPages.name,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "Trust pages were not verified (%{reason}).",
  details_bindings: { reason },
  recommendation: null,
  why,
  code_example: null,
  references,
});

/** `site_root?/1`. */
const isSiteRoot = (url: string): boolean => {
  const parsed = newUri(url);
  return (
    parsed.ok &&
    (parsed.uri.scheme === "http" || parsed.uri.scheme === "https") &&
    parsed.uri.host !== undefined &&
    rootPath.test(parsed.uri.path ?? "/")
  );
};

/** `home_path?/1`. */
const isHomePath = (url: string): boolean => {
  const parsed = newUri(url);
  return parsed.ok && rootPath.test(parsed.uri.path ?? "/");
};

/** `resolve_url/2` of `ResponseAuthenticity`. `undefined` where Elixir gives `nil` or rescues. */
const resolveUrl = (baseUrl: string, target: string): string | undefined => {
  const targetUri = newUri(target);
  if (!targetUri.ok || targetUri.uri.userinfo !== undefined) {
    return undefined;
  }
  const base = newUri(baseUrl);
  const merged = base.ok ? mergeUri(base.uri, targetUri.uri) : undefined;
  return merged === undefined ? undefined : uriToString(merged);
};

interface Link {
  readonly path: string;
  readonly url: string;
}

/**
 * `ResponseAuthenticity.same_origin_links/2`: the same-origin `<a href>`
 * targets of a page, without fragments, without userinfo and without URLs
 * over 2048 bytes. Each pair occurs one time.
 */
const sameOriginLinks = (
  baseUrl: string,
  elements: ReadonlyArray<HtmlElement>,
): ReadonlyArray<Link> => {
  const seen = new Set<string>();
  const readHrefs = new Set<string>();
  const links: Array<Link> = [];
  for (const href of anchorHrefs(elements)) {
    // The same href gives the same link, which the loop already kept or dropped.
    if (readHrefs.has(href)) {
      continue;
    }
    readHrefs.add(href);
    const link = sameOriginLink(baseUrl, href);
    const key = link === undefined ? "" : `${link.path.length}:${link.path}${link.url}`;
    if (link !== undefined && !seen.has(key)) {
      seen.add(key);
      links.push(link);
    }
  }
  return links;
};

/** `Floki.attribute(doc, "a[href]", "href")`: the first `href` of each `a` element. */
const anchorHrefs = (elements: ReadonlyArray<HtmlElement>): ReadonlyArray<string> =>
  Arr.flatMap(elements, (element) => {
    const href = getAttribute(element, "href");
    return element.tag === "a" && href !== undefined ? [href] : [];
  });

/** One `href` of `same_origin_links/2`, or `undefined` when the link is dropped. */
const sameOriginLink = (baseUrl: string, href: string): Link | undefined => {
  const url = resolveUrl(baseUrl, trim(href));
  const parsed = url === undefined ? undefined : newUri(url);
  if (parsed === undefined || !parsed.ok) {
    return undefined;
  }
  const withoutFragment = uriToString({ ...parsed.uri, fragment: undefined });
  return withoutFragment !== undefined &&
    byteSize(withoutFragment) <= maxLinkUrlBytes &&
    sameOrigin(baseUrl, withoutFragment)
    ? { path: parsed.uri.path ?? "/", url: withoutFragment }
    : undefined;
};

interface Candidate {
  readonly kind: Kind;
  readonly url: string;
}

/** `TrustPages.candidates/2`. */
export const trustPageCandidates = (
  baseUrl: string,
  elements: ReadonlyArray<HtmlElement>,
): ReadonlyArray<Candidate> => {
  const links = sameOriginLinks(baseUrl, elements);
  return Arr.map(kinds, ({ kind, pattern, fallback }) => {
    const link = Arr.findFirst(links, (candidate) => pattern.test(candidate.path));
    return { kind, url: link._tag === "Some" ? link.value.url : baseUrl + fallback };
  });
};

/** The outcome of one page. An error is an Elixir reason term as its label text. */
type Outcome =
  | { readonly _tag: "Verified"; readonly chars: number }
  | { readonly _tag: "Thin"; readonly chars: number }
  | { readonly _tag: "Status"; readonly status: number }
  | { readonly _tag: "Error"; readonly label: string }
  | { readonly _tag: "FetchFailed"; readonly error: FetchError };

/** `outcome_label/1` for a fetch error: an atom gives its name, any other term its `inspect/1` text. */
const errorLabel = (error: FetchError): string => {
  const inspected = inspectReason(error);
  return Str.startsWith(inspected, ":") ? Str.slice(inspected, 1) : inspected;
};

/** The cause of a fetch error in words (`evidenceTexts: "plain"`). */
const plainErrorLabel = (error: FetchError): string => {
  const cause = reasonTermCause(inspectReason(error));
  return (cause === undefined ? undefined : causeMessage(cause)) ?? "the request failed";
};

const fetchPage = (fetcher: FetcherShape, url: string): Effect.Effect<PageResult, FetchError> => {
  if (fetcher.supports("fetchPageSameOrigin")) {
    return fetcher.fetchPageSameOrigin(url);
  }
  return fetcher.supports("fetchPage")
    ? fetcher.fetchPage(url)
    : Effect.fail(new UnsupportedFetcherOperation({}));
};

/** The outcome of a 2xx page (the `cond` of `verify/4`). */
const pageOutcome = (baseUrl: string, homeText: string, response: PageResult): Outcome => {
  const pageText = visibleText(response.body);
  if (!sameOrigin(baseUrl, response.final_url)) {
    return { _tag: "Error", label: "cross_origin" };
  }
  if (isHomePath(response.final_url)) {
    return { _tag: "Error", label: "soft_404" };
  }
  if (homeText !== "" && slice(pageText, 0, comparisonChars) === homeText) {
    return { _tag: "Error", label: "soft_404" };
  }
  const chars = length(pageText);
  return chars >= minChars ? { _tag: "Verified", chars } : { _tag: "Thin", chars };
};

const isSuccessStatus = (status: number): boolean =>
  Number.isInteger(status) && status >= 200 && status <= 299;

/** `verify/4`. */
const verify = (
  baseUrl: string,
  url: string,
  homeText: string,
  fetcher: FetcherShape,
): Effect.Effect<Outcome> =>
  Effect.map(Effect.result(fetchPage(fetcher, url)), (result): Outcome => {
    if (Result.isFailure(result)) {
      return { _tag: "FetchFailed", error: result.failure };
    }
    return isSuccessStatus(result.success.status)
      ? pageOutcome(baseUrl, homeText, result.success)
      : { _tag: "Status", status: result.success.status };
  });

/** `outcome_label/1`. */
const outcomeLabel = (outcome: Outcome, texts: CheckerRules["evidenceTexts"]): string => {
  switch (outcome._tag) {
    case "Verified":
      return `ok, ${outcome.chars} chars`;
    case "Thin":
      return `thin, ${outcome.chars} chars`;
    case "Status":
      return `http ${outcome.status}`;
    case "Error":
      return outcome.label;
    case "FetchFailed":
      return texts === "plain" ? plainErrorLabel(outcome.error) : errorLabel(outcome.error);
    default: {
      const exhaustive: never = outcome;
      return exhaustive;
    }
  }
};

interface PageCheck extends Candidate {
  readonly outcome: Outcome;
}

const label = (values: ReadonlyArray<Kind>): string =>
  values.length === 0 ? "none" : Arr.join(values, ", ");

const scored = (count: number): { readonly status: CheckpointStatus; readonly score: number } => {
  switch (count) {
    case 3:
      return { status: "pass", score: trustPages.points.max };
    case 2:
      return { status: "partial", score: trustPages.points.twoPages };
    case 1:
      return { status: "partial", score: trustPages.points.onePage };
    default:
      return { status: "fail", score: 0 };
  }
};

/**
 * Whether the server gave no answer about the content of the page: the
 * request failed, or the status says neither that the page exists nor that
 * it is absent. A page with HTTP 404 or 410 is missing.
 */
const isUnread = ({ outcome }: PageCheck): boolean =>
  outcome._tag === "FetchFailed" ||
  (outcome._tag === "Status" && outcome.status !== 404 && outcome.status !== 410);

type PageTexts = Pick<Checkpoint, "details" | "details_bindings" | "recommendation">;

const publishAdvice = `Publish real /about, /contact and /privacy pages (or localized equivalents linked from the home page) with at least ${minChars} characters of content each, and link them from the footer so agents and crawlers can find them.`;

/** The pages of a result by what the scanner found. */
interface PageGroups {
  readonly verified: ReadonlyArray<Kind>;
  readonly unread: ReadonlyArray<Kind>;
  readonly missing: ReadonlyArray<Kind>;
}

const plainDetails = ({ verified, unread, missing }: PageGroups): string => {
  const some = verified.length > 0;
  if (unread.length === 0) {
    return some
      ? "Verified %{verified}; missing or thin: %{missing}."
      : "No page is verified. Missing or thin: %{missing}.";
  }
  if (missing.length === 0) {
    return some
      ? "Verified %{verified}; no usable response: %{unread}. The scanner could not read these pages."
      : "No page is verified. No usable response: %{unread}. The scanner could not read these pages.";
  }
  return some
    ? "Verified %{verified}; missing or thin: %{missing}; no usable response: %{unread}."
    : "No page is verified. Missing or thin: %{missing}; no usable response: %{unread}.";
};

const plainAdvice = ({ unread, missing }: PageGroups): string => {
  if (unread.length === 0) {
    return publishAdvice;
  }
  return missing.length === 0
    ? "Make sure that the about, contact and privacy pages answer automated clients with HTTP 200 on the same origin. Check the firewall or CDN, the TLS certificate, the redirects and the page size."
    : `Publish about, contact and privacy pages with at least ${minChars} characters of content each, and link them from the home page. For a page without a usable response, check the firewall or CDN, the TLS certificate, the redirects and the page size.`;
};

/** The texts of 2.9 under `evidenceTexts: "plain"` when not every page is verified. */
const plainTexts = (groups: PageGroups, checked: string): PageTexts => ({
  details: plainDetails(groups),
  details_bindings: {
    verified: label(groups.verified),
    missing: label(groups.missing),
    ...(groups.unread.length > 0 ? { unread: label(groups.unread) } : {}),
    checked,
  },
  recommendation: plainAdvice(groups),
});

/** `build/1`. */
const build = (
  results: ReadonlyArray<PageCheck>,
  texts: CheckerRules["evidenceTexts"],
): Checkpoint => {
  const verified = Arr.map(
    Arr.filter(results, (result) => result.outcome._tag === "Verified"),
    (result) => result.kind,
  );
  const missing = Arr.map(
    Arr.filter(results, (result) => result.outcome._tag !== "Verified"),
    (result) => result.kind,
  );
  const unread = Arr.map(Arr.filter(results, isUnread), (result) => result.kind);
  const absent = Arr.filter(missing, (kind) => !Arr.contains(unread, kind));
  const count = verified.length;
  const { status, score } = scored(count);
  const checked = Arr.join(
    Arr.map(
      results,
      (result) => `${result.kind}=${result.url} (${outcomeLabel(result.outcome, texts)})`,
    ),
    ", ",
  );
  return {
    id: trustPages.id,
    name: trustPages.name,
    status,
    score,
    max_score: trustPages.points.max,
    reason_code: reasonCode(status, count === 0 ? "trust_pages_missing" : "trust_pages_incomplete"),
    observed: { verified, missing },
    details:
      count === 3
        ? "About, contact and privacy pages are reachable with substantive content."
        : "Verified %{verified}; missing or thin: %{missing}.",
    details_bindings: {
      verified: label(verified),
      missing: label(missing),
      checked,
    },
    recommendation: count === 3 ? null : publishAdvice,
    ...(texts === "plain" && count < 3
      ? plainTexts({ verified, unread, missing: absent }, checked)
      : {}),
    why,
    code_example: null,
    references,
    evidence: {
      pages: Arr.map(results, (result) => ({
        kind: result.kind,
        url: result.url,
        outcome: outcomeLabel(result.outcome, texts),
      })),
    },
  };
};

/**
 * 2.9 over the pages whose fetch completed (`trustPages: "own_deadline"`):
 * a page past our deadline is not judged, so the share is the verified
 * pages over the judged pages.
 */
const judgedOnly = (
  done: ReadonlyArray<PageCheck>,
  texts: CheckerRules["evidenceTexts"],
): Checkpoint => {
  const result = build(done, texts);
  const verified = Arr.filter(done, (check) => check.outcome._tag === "Verified").length;
  const status = verified === done.length ? "pass" : verified === 0 ? "fail" : "partial";
  return {
    ...result,
    status,
    score: verified,
    max_score: done.length,
    ...(status === "pass" && texts === "plain"
      ? {
          details:
            "Verified %{verified}. The other pages did not answer within the time limit, so they are not measured.",
        }
      : {}),
    recommendation: status === "pass" ? null : (result.recommendation ?? null),
    reason_code: reasonCode(
      status,
      verified === 0 ? "trust_pages_missing" : "trust_pages_incomplete",
    ),
  };
};

const checkRoot = (
  baseUrl: string,
  html: string,
  elements: ReadonlyArray<HtmlElement>,
  fetcher: FetcherShape,
  rules: CheckerRules,
): Effect.Effect<Checkpoint> => {
  const candidates = trustPageCandidates(baseUrl, elements);
  const homeText = slice(visibleText(html), 0, comparisonChars);
  return Effect.map(
    runParallel(
      Arr.map(candidates, (candidate) => verify(baseUrl, candidate.url, homeText, fetcher)),
      fetchTimeoutMillis,
    ),
    (outcomes) => {
      const checks = Arr.map(
        candidates,
        (candidate, index): PageCheck & { readonly done: boolean } => {
          const outcome = outcomes[index];
          return {
            ...candidate,
            done: outcome?._tag === "Ok",
            outcome: outcome?._tag === "Ok" ? outcome.value : { _tag: "Error", label: "timeout" },
          };
        },
      );
      switch (rules.trustPages) {
        case "shared_deadline":
          return build(checks, rules.evidenceTexts);
        case "own_deadline": {
          // A page fetch that runs past its own deadline is not measured: it
          // leaves the judged pages, and no completed fetch is no result.
          const done = Arr.filter(checks, (check) => check.done);
          if (checks.length > 0 && done.length === 0) {
            return probeTimeoutCheckpoint(rules, trustPages.id, 0);
          }
          return done.length === checks.length
            ? build(done, rules.evidenceTexts)
            : judgedOnly(done, rules.evidenceTexts);
        }
        default: {
          const exhaustive: never = rules.trustPages;
          return exhaustive;
        }
      }
    },
  );
};

/**
 * `TrustPages.check/3`: verifies the trust pages only when the scanned URL is
 * a site root or a locale root. `fetcher` is `undefined` where the Elixir
 * checker has no `fetcher:` option.
 */
export const trustPagesCheckpoint = (
  scannedUrl: string,
  html: string,
  elements: ReadonlyArray<HtmlElement>,
  fetcher: FetcherShape | undefined,
  rules: CheckerRules = elixirCheckerRules("2026-10-30"),
): Effect.Effect<Checkpoint> => {
  if (!isSiteRoot(scannedUrl)) {
    return Effect.succeed(skip("not_site_root"));
  }
  return fetcher === undefined
    ? Effect.succeed(skip("fetcher_unavailable"))
    : checkRoot(extractBaseUrl(scannedUrl), html, elements, fetcher, rules);
};
