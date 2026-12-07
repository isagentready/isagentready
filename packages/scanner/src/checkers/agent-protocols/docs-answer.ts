/**
 * Port of `AgentProtocols.DocsAnswer`: checkpoint 4.30, docs pages that
 * answer.
 *
 * A docs link (4.24) helps only when the docs pages answer in raw HTML. The
 * probe fetches the docs link and at most two more docs pages that it links
 * on the same host. The docs link can be on a docs host of the scanned site,
 * for example `docs.example.com` for `example.com`. Links to SDK, CLI and
 * install pages come first, because 4.28 reads the same pages. Each page
 * must return HTTP 200, render at least 500 characters of text without
 * JavaScript and have two or more `h1` to `h3` headings. A code block counts
 * as tagged when the `pre` has `data-lang` or `data-language`, or holds a
 * `code` with a `language-*` class.
 *
 * A docs link to a machine contract (for example a `service-doc` Link
 * header to `/openapi.json`) is not a docs page, so the probe returns no
 * pages and the check skips. The probe sends GET requests only, through
 * `fetchPageSameSite`, so each request and redirect stays on the site of the
 * scanned page. A fetcher without that operation falls back to
 * `fetchPageSameOrigin`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import { length, splitWords, trim } from "../../elixir.ts";
import type { FetchError } from "../../fetch-errors.ts";
import { Fetcher, type PageResult } from "../../fetcher.ts";
import { runParallel, visibleText } from "../../helpers.ts";
import { type HtmlElement, parseDocument } from "../../html/parser.ts";
import { attribute, attributeOf, find } from "../../html/query.ts";
import { parseHtml } from "../../html-analyzer.ts";
import { sameSite } from "../../origin.ts";
import { asciiSpace } from "../../regex.ts";
import { mergeUri, parseUri, strictUri, type Uri, uriToString } from "../../uri.ts";
import { elixirFloatText } from "./extended-support.ts";
import type { DocsAnswerModule, DocsPage, Probe } from "./module.ts";
import { skipCheckpoint } from "./support.ts";
import { limitText } from "../../site-values.ts";

const id = "4.30";
const name = "Docs pages that answer";
const maxScore = 10;
/** The points of each outcome. The decision code reads them here. */
const points = { full: maxScore, partial: 5, none: 0 } as const;
const maxPages = 3;
const minTextLength = 500;
const minHeadings = 2;
// The stage budget is at most 14 s. The first page can use most of it.
const followTimeoutMillis = 4_000;

// Each pattern runs on one URL path or one attribute value and has no nested
// repetition: linear.
const skipExtensions = /\.(?:png|jpe?g|gif|svg|webp|pdf|zip|css|js|json|xml|ico)$/i;
const contractExtensions = /\.(?:json|ya?ml)$/i;
const docsHostLabels: ReadonlyArray<string> = ["developer", "developers", "docs", "documentation"];
// 4.28 reads the same pages, so links to SDK, CLI and install pages come first.
const installPath =
  /(?:^|[/_-])(?:sdks?|cli|install(?:ation|ing)?|librar(?:y|ies)|quick-?start|get(?:ting)?-started)(?:$|[/_.-])/i;
// Anchored at the start of the body. One optional space run, then literals: linear.
const contractBody = new RegExp(
  `^${asciiSpace}*(?:[{[]|(?:openapi|swagger|asyncapi)${asciiSpace}*:)`,
  "i",
);
// One open tag prefix per match: linear.
const headingTag = new RegExp(`<h[1-3](?:${asciiSpace}|>)`, "gi");
const languageAttribute = /^[a-z0-9][\w+#.-]*$/i;
const languageClass = /^language-[a-z0-9][\w+#.-]*$/i;

const why =
  "Agents read docs pages as raw HTML. The scan measures text, headings and code formatting. It does not verify that the text answers a user question.";

const references = [
  { title: "agentready.org AR-READ-04", url: "https://www.agentready.org/#read" },
  { title: "agentready.org AR-READ-05", url: "https://www.agentready.org/#read" },
];

type PageGet = (url: string) => Effect.Effect<PageResult, FetchError>;

const isContractUrl = (url: string): boolean => contractExtensions.test(parseUri(url).path ?? "");

/** `fetch/2`: one page, also when the fetch fails. */
const fetchPage = (url: string, get: PageGet): Probe<DocsPage> =>
  Effect.map(Effect.result(get(url)), (result): DocsPage =>
    Result.isSuccess(result)
      ? { url: result.success.final_url, status: result.success.status, html: result.success.body }
      : { url, status: null, html: "" },
  );

/** `String.trim_trailing(path, "/")`: removes every trailing slash. */
const trimTrailingSlashes = (path: string): string => Str.replace(path, /\/+$/, "");

const normalize = (path: string | undefined): string =>
  path === undefined ? "/" : trimTrailingSlashes(path);

// A docs host (docs.example.com) or a docs link at the host root allows every
// path. A link to /docs on another host allows paths below /docs only.
const docsPrefix = (base: Uri): string => {
  const label = Str.split(base.host ?? "", ".")[0] ?? "";
  return Arr.contains(docsHostLabels, label) ||
    base.path === undefined ||
    base.path === "" ||
    base.path === "/"
    ? "/"
    : `${trimTrailingSlashes(base.path)}/`;
};

/** A link on the docs host, below the docs prefix, not the page itself and not an asset. */
const isFollowable = (base: Uri, prefix: string, uri: Uri): boolean =>
  uri.host === base.host &&
  (uri.scheme === "http" || uri.scheme === "https") &&
  Str.startsWith(uri.path ?? "/", prefix) &&
  normalize(uri.path) !== normalize(base.path) &&
  !skipExtensions.test(uri.path ?? "");

/** `docs_links/2`: the same-host docs links of the first page, install pages first. */
const docsLinks = (docsUrl: string, html: string): ReadonlyArray<string> => {
  const base = parseUri(docsUrl);
  const prefix = docsPrefix(base);
  const doc = parseHtml(html);
  if (doc === undefined) {
    return [];
  }
  const links = Arr.filterMap(attributeOf(doc, "a[href]", "href"), (href) => {
    const target = strictUri(trim(href));
    const uri = target === undefined ? undefined : mergeUri(base, target);
    const url =
      uri !== undefined && isFollowable(base, prefix, uri)
        ? uriToString({ ...uri, fragment: undefined, query: undefined })
        : undefined;
    return url === undefined ? Result.failVoid : Result.succeed(url);
  });
  const unique = Arr.dedupe(links);
  // A stable sort: install pages first, each group in document order.
  return [
    ...Arr.filter(unique, (url) => installPath.test(parseUri(url).path ?? "")),
    ...Arr.filter(unique, (url) => !installPath.test(parseUri(url).path ?? "")),
  ];
};

// The links resolve against the final URL of the first page, so a redirect
// from example.com/docs to docs.example.com follows docs.example.com links.
const follow = (docsUrl: string, html: string, get: PageGet): Probe<ReadonlyArray<DocsPage>> =>
  Effect.map(
    runParallel(
      Arr.map(docsLinks(docsUrl, html).slice(0, maxPages - 1), (url) => fetchPage(url, get)),
      followTimeoutMillis,
    ),
    (results) => Arr.flatMap(results, (result) => (result._tag === "Ok" ? [result.value] : [])),
  );

/** `DocsAnswer.probe/3`: the docs link and up to two linked docs pages. */
export const probeDocsPages = (
  docsUrl: string | null,
  siteUrl: string,
): Probe<ReadonlyArray<DocsPage>> =>
  Effect.gen(function* () {
    if (docsUrl === null) {
      return [];
    }
    const fetcher = yield* Fetcher;
    const get: PageGet | undefined = fetcher.supports("fetchPageSameSite")
      ? (url) => fetcher.fetchPageSameSite(url, siteUrl)
      : fetcher.supports("fetchPageSameOrigin")
        ? (url) => fetcher.fetchPageSameOrigin(url)
        : undefined;
    if (get === undefined || !sameSite(siteUrl, docsUrl) || isContractUrl(docsUrl)) {
      return [];
    }
    const first = yield* fetchPage(docsUrl, get);
    if (first.status !== 200) {
      return [first];
    }
    if (contractBody.test(first.html)) {
      return [];
    }
    return [first, ...(yield* follow(first.url, first.html, get))];
  });

interface MeasuredPage {
  readonly url: string;
  readonly http_status: number | null;
  readonly text_length: number;
  readonly headings: number;
  readonly pre_blocks: number;
  readonly tagged_pre_blocks: number;
}

const isTaggedBlock = (block: HtmlElement): boolean =>
  Arr.some([...attribute(block, "data-lang"), ...attribute(block, "data-language")], (value) =>
    languageAttribute.test(value),
  ) ||
  Arr.some(attribute(find(block, "code"), "class"), (classes) =>
    Arr.some(splitWords(classes), (token) => languageClass.test(token)),
  );

const measure = (page: DocsPage): MeasuredPage & { readonly readable: boolean } => {
  const textLength = length(visibleText(page.html));
  const headings = Array.from(Str.matchAll(page.html, headingTag)).length;
  const blocks = find(parseDocument(page.html), "pre");
  const tagged = Arr.filter(blocks, isTaggedBlock).length;
  return {
    // A docs URL of the site: bounded.
    url: limitText(page.url, "url"),
    http_status: page.status,
    text_length: textLength,
    headings,
    pre_blocks: blocks.length,
    tagged_pre_blocks: tagged,
    readable: page.status === 200 && textLength >= minTextLength && headings >= minHeadings,
  };
};

/** `Float.round(value, 2)`: half up on the exact binary value, as `toFixed`. */
const roundTo2 = (value: number): number => Number(value.toFixed(2));

interface Observed {
  readonly pages: ReadonlyArray<MeasuredPage>;
  readonly answering_pages: number;
  readonly readable_pages: number;
  readonly code_ratio: number | null;
}

const details = (reasonCode: string | null): string => {
  switch (reasonCode) {
    case null:
      return "%{answering} of %{sampled} sampled docs pages contain readable text and headings in raw HTML (tagged code ratio %{code_ratio}).";
    case "docs_code_not_language_tagged":
      return "The sampled docs pages contain readable text, but only %{code_ratio} of the code blocks have a language tag.";
    case "docs_pages_partly_answering":
      return "Only %{answering} of %{sampled} sampled docs pages contain readable text and headings in raw HTML.";
    default:
      return "None of the %{sampled} sampled docs pages has readable raw HTML (status 200, text and headings).";
  }
};

const build = (
  status: CheckpointStatus,
  score: number,
  reasonCode: string | null,
  observed: Observed,
): Checkpoint => ({
  id,
  name,
  status,
  score,
  max_score: maxScore,
  reason_code: reasonCode,
  observed: { ...observed, pages: Arr.map(observed.pages, (page) => ({ ...page })) },
  evidence: {
    verification_scope: "sampled_html_structure_and_code_tags",
    factual_answers: "unknown",
    task_success: "unknown",
  },
  details: details(reasonCode),
  details_bindings: {
    answering: String(observed.answering_pages),
    sampled: String(observed.pages.length),
    code_ratio: observed.code_ratio === null ? "none" : elixirFloatText(observed.code_ratio),
  },
  recommendation:
    status === "pass"
      ? null
      : 'Render docs pages on the server with a clear heading structure and some paragraphs of text. Tag each code block with its language (<pre><code class="language-bash">).',
  why,
  code_example:
    status === "pass"
      ? null
      : '<h1>Create an item</h1>\n<h2>Request</h2>\n<pre><code class="language-bash">curl -X POST https://api.example.com/v1/items</code></pre>',
  references,
});

const skip = (reason: "docs_link_not_a_page" | "docs_link_not_found"): Checkpoint => ({
  ...skipCheckpoint(id, name, 0),
  details:
    reason === "docs_link_not_a_page"
      ? "Skipped because the developer docs link (4.24) points at a machine contract, not a page."
      : "Skipped because the scan found no developer docs link (4.24).",
  details_bindings: { skip_reason: reason },
  evidence: { skip_reason: reason },
});

/** `DocsAnswer.checkpoint/2`: 4.30 from the 4.24 checkpoint and the fetched pages. */
export const docsAnswerCheckpoint = (
  docsLink: Checkpoint | null,
  pages: ReadonlyArray<DocsPage>,
): Checkpoint => {
  if (pages.length === 0) {
    return docsLink?.id === "4.24" && docsLink.status === "pass"
      ? skip("docs_link_not_a_page")
      : skip("docs_link_not_found");
  }
  const measured = Arr.map(pages, measure);
  const readable = Arr.filter(measured, (page) => page.readable).length;
  const preTotal = Arr.reduce(measured, 0, (total, page) => total + page.pre_blocks);
  const preTagged = Arr.reduce(measured, 0, (total, page) => total + page.tagged_pre_blocks);
  const observed: Observed = {
    pages: Arr.map(measured, ({ readable: _readable, ...page }) => page),
    answering_pages: readable,
    readable_pages: readable,
    code_ratio: preTotal > 0 ? roundTo2(preTagged / preTotal) : null,
  };
  if (readable === 0) {
    return build("fail", points.none, "docs_pages_not_answering", observed);
  }
  if (readable < measured.length) {
    return build("partial", points.partial, "docs_pages_partly_answering", observed);
  }
  return preTagged < preTotal
    ? build("partial", points.partial, "docs_code_not_language_tagged", observed)
    : build("pass", points.full, null, observed);
};

/** The 4.30 module of the composition. */
export const docsAnswer: DocsAnswerModule = {
  probe: probeDocsPages,
  checkpoint: docsAnswerCheckpoint,
};
