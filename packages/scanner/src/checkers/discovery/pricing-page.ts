/**
 * Port of `Discovery.PricingPage`: checkpoint 1.15, a first-party pricing
 * page.
 *
 * The check finds a same-origin pricing link on the home page (by path or by
 * link text). Without a link it probes `/pricing` once. The page must answer
 * HTTP 200 on the same origin, must not be the home page, and must show
 * prices in the server HTML. When the pricing page has the same visible text
 * as the home page (a soft 404), its prices do not count.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { Checkpoint } from "../../checkpoint.ts";
import { trim } from "../../elixir.ts";
import { type FetchError, UnsupportedFetcherOperation } from "../../fetch-errors.ts";
import { Fetcher, type FetcherShape, type PageResult } from "../../fetcher.ts";
import { visibleText } from "../../helpers.ts";
import { sameOrigin } from "../../origin.ts";
import { asciiSpace, unicodeSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";
import { mergeUri, newUri, parseUri, uriToString } from "../../uri.ts";
import { discoveryPoints } from "./points.ts";

const id = "1.15";
const name = "First-party pricing page";
const maxScore = discoveryPoints["1.15"].max;
const probePath = "/pricing";

const pricingPath = /\/(?:pricing|prices|plans|plans-and-pricing|tarieven|prijzen)(?:[/?#.]|$)/i;
const pricingText = new RegExp(
  `^${asciiSpace}*(?:pricing|prices|plans(?: (?:&|and) pricing)?|prijzen|tarieven)${asciiSpace}*$`,
  "i",
);
const hrefPattern = new RegExp(`\\bhref${asciiSpace}*=${asciiSpace}*["']([^"']+)["']`, "i");
const homePath = /^\/?(?:[a-z]{2}(?:-[a-z]{2})?\/?)?$/i;

const why =
  "Agents that compare products quote prices from the source. A first-party pricing page with prices in the raw HTML gives them a correct answer. Prices that load with JavaScript or are only on third-party sites give wrong or missing quotes.";
const references = [
  { title: "agentready.org AR-READ-11", url: "https://www.agentready.org/#read" },
  { title: "Schema.org Offer", url: "https://schema.org/Offer" },
];
const recommendation =
  "Serve a first-party pricing page, for example /pricing, that returns HTTP 200. Show the prices in the server HTML. Add Offer schema to each plan.";
const codeExample =
  '<h2>Team</h2>\n<p>€49 per month</p>\n<script type="application/ld+json">\n{"@context": "https://schema.org", "@type": "Offer", "name": "Team", "price": "49", "priceCurrency": "EUR"}\n</script>';

// ── Prices ────────────────────────────────────────────────────────────────

// PCRE with the `u` flag: `\d` is any decimal digit, `\s` is Unicode white space,
// and `\w` holds letters, numbers, marks and connector punctuation.
const symbolPrice = new RegExp(`[$€£¥]${unicodeSpace}?\\p{Nd}`, "u");
const numberRun = /[\p{Nd}.,]+/gu;
const digit = /\p{Nd}/u;
const space = new RegExp(`^${unicodeSpace}$`, "u");
const wordCharacter = /^[\p{L}\p{N}\p{Mn}\p{Pc}]$/u;
const currencies = ["€", "EUR", "USD", "GBP", "CHF"];

/** `\b` after a currency code: the boundary between the code and the next character. */
const boundaryAfter = (code: string, next: string | undefined): boolean => {
  const codeIsWord = code !== "€";
  const nextIsWord = next !== undefined && wordCharacter.test(next);
  return codeIsWord !== nextIsWord;
};

const currencyAt = (text: string, index: number): boolean =>
  Arr.some(
    currencies,
    (code) =>
      Str.startsWith(Str.slice(text, index, index + code.length), code) &&
      boundaryAfter(
        code,
        Array.from(Str.slice(text, index + code.length, index + code.length + 2))[0],
      ),
  );

/**
 * `@price`: `(?:[$€£¥]\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|EUR|USD|GBP|CHF)\b)` with
 * the `u` flag. A JavaScript regex backtracks over every start in a long
 * digit run. The second branch can only end at the end of a maximal run of
 * `[\d.,]` that holds a digit, so one pass over the runs decides it.
 */
const hasPrice = (text: string): boolean => {
  if (symbolPrice.test(text)) {
    return true;
  }
  numberRun.lastIndex = 0;
  for (let run = numberRun.exec(text); run !== null; run = numberRun.exec(text)) {
    const end = numberRun.lastIndex;
    if (
      digit.test(run[0]) &&
      (currencyAt(text, end) || (space.test(text[end] ?? "") && currencyAt(text, end + 1)))
    ) {
      return true;
    }
  }
  return false;
};

const offerTypes = ["Offer", "AggregateOffer", "PriceSpecification", "UnitPriceSpecification"];
const typeKey = /"@type"/g;
const asciiSpaces = new RegExp(`${asciiSpace}*`, "y");

const skipSpaces = (body: string, index: number): number => {
  asciiSpaces.lastIndex = index;
  asciiSpaces.exec(body);
  return asciiSpaces.lastIndex;
};

/**
 * `@offer_schema`: `"@type"\s*:\s*\[?\s*"(?:Offer|...)"` without the `u`
 * flag. Two `\s*` around an optional `[` backtrack over the same space run
 * in a regex. This scan reads each run once.
 */
const hasOfferSchema = (body: string): boolean => {
  for (let at = indexFrom(typeKey, body, 0); at !== -1; at = indexFrom(typeKey, body, at + 1)) {
    let index = skipSpaces(body, at + 7);
    if (body[index] !== ":") {
      continue;
    }
    index = skipSpaces(body, index + 1);
    index = skipSpaces(body, body[index] === "[" ? index + 1 : index);
    const quoted = Str.slice(body, index, index + 25);
    if (Arr.some(offerTypes, (type) => Str.startsWith(quoted, `"${type}"`))) {
      return true;
    }
  }
  return false;
};

// ── Links ─────────────────────────────────────────────────────────────────

/** The path of `url` is the home page, optionally with a language prefix. */
const isHome = (url: string): boolean => homePath.test(parseUri(url).path ?? "/");

/** `resolve/2`: the absolute URL of `href` without its fragment, or `undefined`. */
const resolve = (baseUrl: string, href: string): string | undefined => {
  const base = newUri(baseUrl);
  const target = newUri(trim(href));
  if (!base.ok || !target.ok || target.uri.userinfo !== undefined) {
    return undefined;
  }
  const merged = mergeUri(base.uri, target.uri);
  return merged === undefined ? undefined : uriToString({ ...merged, fragment: undefined });
};

const pricingTarget = (url: string, inner: string): boolean =>
  !isHome(url) &&
  (pricingPath.test(parseUri(url).path ?? "/") || pricingText.test(visibleText(inner)));

const anchorOpen = /<a(?![A-Za-z0-9_])/gi;
const anchorClose = /<\/a>/gi;
const greater = />/g;

/**
 * The matches of `@anchor` (`<a\b([^>]*)>(.*?)<\/a>` with the `i` and `s`
 * flags) as `[attributes, inner]` pairs, in order. A lazy regex takes
 * quadratic time on many `<a` without an end tag. Without a `>` or an end
 * tag after a candidate, no later candidate matches.
 */
const anchors = (html: string): ReadonlyArray<readonly [string, string]> => {
  const found: Array<readonly [string, string]> = [];
  let from = 0;
  while (true) {
    const start = indexFrom(anchorOpen, html, from);
    const gt = start === -1 ? -1 : indexFrom(greater, html, start + 2);
    const close = gt === -1 ? -1 : indexFrom(anchorClose, html, gt + 1);
    if (close === -1) {
      return found;
    }
    found.push([Str.slice(html, start + 2, gt), Str.slice(html, gt + 1, close)]);
    from = close + 4;
  }
};

/** `pricing_link/2`: the first same-origin pricing link of the home page. */
const pricingLink = (baseUrl: string, html: string): string | undefined => {
  for (const [attributes, inner] of anchors(html)) {
    const href = hrefPattern.exec(attributes)?.[1];
    const url = href === undefined ? undefined : resolve(baseUrl, href);
    if (url !== undefined && sameOrigin(baseUrl, url) && pricingTarget(url, inner)) {
      return url;
    }
  }
  return undefined;
};

// ── Checkpoint ────────────────────────────────────────────────────────────

type Source = "link" | "probe";
type Status = "pass" | "partial" | "fail";

const details: Readonly<Record<Status, string>> = {
  pass: "The pricing page %{url} shows prices in the server HTML.",
  partial: "The pricing page %{url} answers, but the server HTML shows no prices.",
  fail: "The linked pricing page %{url} did not answer (HTTP %{status}).",
};

const build = (
  status: Status,
  score: number,
  reasonCode: string | null,
  observed: { readonly url: string; readonly http_status: number | null } & Readonly<
    Record<string, string | number | boolean | null>
  >,
): Checkpoint => ({
  id,
  name,
  status,
  score,
  max_score: maxScore,
  reason_code: reasonCode,
  observed,
  details: details[status],
  details_bindings: {
    url: observed.url,
    status: observed.http_status === null ? "none" : String(observed.http_status),
  },
  recommendation: status === "pass" ? null : recommendation,
  why,
  code_example: status === "pass" ? null : codeExample,
  references,
});

const skip: Checkpoint = {
  id,
  name,
  status: "skip",
  score: 0,
  max_score: 0,
  details: "Skipped because the site shows no pricing link and no pricing page at /pricing.",
  details_bindings: { skip_reason: "no_pricing_signal" },
  recommendation: null,
  why,
  code_example: null,
  references,
};

const unreachable = (
  url: string,
  source: Source,
  status: number | null,
  finalUrl: string | null,
): Checkpoint =>
  source === "probe"
    ? skip
    : build("fail", 0, "pricing_page_unreachable", {
        url,
        source,
        http_status: status,
        final_url: finalUrl,
      });

const evaluate = (
  url: string,
  source: Source,
  page: PageResult,
  baseUrl: string,
  homeHtml: string,
): Checkpoint => {
  const finalUrl = page.final_url;
  if (page.status !== 200) {
    return unreachable(url, source, page.status, null);
  }
  if (!sameOrigin(baseUrl, finalUrl) || isHome(finalUrl)) {
    return unreachable(url, source, 200, finalUrl);
  }
  const text = visibleText(page.body);
  const sameAsHome = text === visibleText(homeHtml);
  const prices = !sameAsHome && hasPrice(text);
  const observed = {
    url: finalUrl,
    source,
    http_status: 200,
    prices_in_html: prices,
    same_as_home: sameAsHome,
    offer_schema: hasOfferSchema(page.body),
  };
  if (prices) {
    return build("pass", maxScore, null, observed);
  }
  return source === "link"
    ? build("partial", discoveryPoints["1.15"].partial, "pricing_prices_not_in_html", observed)
    : skip;
};

const fetchPage = (fetcher: FetcherShape, url: string): Effect.Effect<PageResult, FetchError> =>
  fetcher.supports("fetchPageSameOrigin")
    ? fetcher.fetchPageSameOrigin(url)
    : Effect.fail(new UnsupportedFetcherOperation({}));

/** `check/3`: runs checkpoint 1.15 against the home page HTML. */
export const checkPricingPage = (
  baseUrl: string,
  html: string,
): Effect.Effect<Checkpoint, never, Fetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const link = pricingLink(baseUrl, html);
    const url = link ?? `${baseUrl}${probePath}`;
    const source: Source = link === undefined ? "probe" : "link";
    return yield* Effect.match(fetchPage(fetcher, url), {
      onFailure: () => unreachable(url, source, null, null),
      onSuccess: (page) => evaluate(url, source, page, baseUrl, html),
    });
  });
