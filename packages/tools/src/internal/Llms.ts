/**
 * The text rules and the site draft of the llms.txt generator. Only the
 * quota checked entry point of `LlmsTxtGenerator.ts` fetches a draft.
 * Port of `Isagentready.Tools.LlmsTxtGenerator`: builds a draft llms.txt in
 * the llmstxt.org format. An H1 with the site name, a blockquote summary,
 * optional details and H2 sections with link lists.
 *
 * `draftLlmsTxt` prefills the fields from the homepage and from the sitemap
 * that checkpoint 1.3 finds. `render` is pure, so a visitor can also fill the
 * fields by hand.
 */
import { sitemapUrls } from "@isagentready/scanner/checkers/discovery/robots";
import { validLlmsTxt } from "@isagentready/scanner/checkers/discovery/sitemap-llms";
import {
  graphemes,
  isElixirWhitespace,
  slice,
  trim,
  trimTrailing,
  upcase,
} from "@isagentready/scanner/elixir";
import type { Fetcher } from "@isagentready/scanner/fetcher";
import { extractBaseUrl, isHtmlDocument } from "@isagentready/scanner/helpers";
import { parseDocument, type HtmlNode } from "@isagentready/scanner/html/parser";
import { attributeOf, find, text } from "@isagentready/scanner/html/query";
import { sameOrigin } from "@isagentready/scanner/origin";
import { parseSitemap } from "@isagentready/scanner/sitemap-xml";
import { uriDecode } from "@isagentready/scanner/percent-decode";
import { parseUri } from "@isagentready/scanner/uri";
import { encodeUtf8, sanitizeUtf8 } from "@isagentready/scanner/utf8";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { okPage, type ToolBudget, type ToolFetches, withToolBudget } from "./Budget.ts";
import {
  NameRequired,
  type RequestBudgetExceeded,
  type ToolTimeout,
  type UnexpectedStatus,
  type Unreachable,
} from "../Errors.ts";
import type { Target } from "../Target.ts";

/** The editable fields, in form order. */
export const fieldNames = ["name", "summary", "details", "sections"] as const;
export type FieldName = (typeof fieldNames)[number];

/** The most characters (graphemes) of each field. */
export const fieldLimits: Readonly<Record<FieldName, number>> = {
  name: 200,
  summary: 1_000,
  details: 5_000,
  sections: 50_000,
};

export type Fields = Readonly<Record<FieldName, string>>;

const maxLinks = 30;
const maxSitemapCandidates = 3;
const maxChildSitemaps = 2;
const maxExistingBytes = 64 * 1024;

/**
 * One draft reads the homepage, robots.txt, at most 3 sitemap candidates with
 * at most 2 child sitemaps each, and llms.txt: 12 requests. All of them share
 * one deadline of 20 seconds (`@draft_timeout_ms`).
 */
export const draftBudget: ToolBudget = {
  maxRequests: 1 + 1 + maxSitemapCandidates * (1 + maxChildSitemaps) + 1,
  deadline: "20 seconds",
  maxBodyBytes: 2_000_000,
};

/** The title separators: pipe, hyphen, en dash, em dash and middle dot, each between spaces. */
const titleSeparators: ReadonlyArray<string> = Arr.map(
  [0x7c, 0x2d, 0x2013, 0x2014, 0xb7],
  (code) => ` ${String.fromCodePoint(code)} `,
);
const pageExtensions = [".html", ".htm", ".php", ".aspx"];

/** The non-breaking spaces. `String.split/1` does not split on them. */
const nonBreaking: ReadonlySet<string> = new Set(["\u00a0", "\u2007", "\u202f"]);

/** `String.split/1`: the words between Unicode whitespace, except the non-breaking spaces. */
const words = (value: string): ReadonlyArray<string> => {
  const result: Array<string> = [];
  let current = "";
  for (const character of value) {
    if (isElixirWhitespace(character) && !nonBreaking.has(character)) {
      if (current !== "") {
        result.push(current);
      }
      current = "";
    } else {
      current += character;
    }
  }
  return current === "" ? result : [...result, current];
};

/** `clean_text/1`: one space between words. */
const cleanText = (value: string): string => Arr.join(words(value), " ");

type FieldInput = Partial<Record<FieldName, unknown>>;

const field = (fields: FieldInput, key: FieldName): string => {
  const value = fields[key];
  return typeof value === "string" ? slice(value, 0, fieldLimits[key]) : "";
};

const oneLine = (fields: FieldInput, key: FieldName): string => cleanText(field(fields, key));

const block = (fields: FieldInput, key: FieldName): string =>
  trim(Str.replaceAll(field(fields, key), "\r\n", "\n"));

/**
 * `render/1`: the fields as llms.txt. The site name is required, because the
 * format starts with an H1. Name and summary stay on one line.
 */
export const render = (fields: FieldInput): Effect.Effect<string, NameRequired> => {
  const name = oneLine(fields, "name");
  if (name === "") {
    return Effect.fail(new NameRequired());
  }
  const summary = oneLine(fields, "summary");
  const parts = Arr.filter(
    [
      `# ${name}`,
      summary === "" ? "" : `> ${summary}`,
      block(fields, "details"),
      block(fields, "sections"),
    ],
    (part) => part !== "",
  );
  return Effect.succeed(`${Arr.join(parts, "\n\n")}\n`);
};

const pathSegments = (url: string): ReadonlyArray<string> =>
  Arr.filter(Str.split(parseUri(url).path ?? "", "/"), (segment) => segment !== "");

const stripExtension = (segment: string): string =>
  Arr.reduce(pageExtensions, segment, (value, extension) =>
    Str.endsWith(value, extension) ? Str.slice(value, 0, value.length - extension.length) : value,
  );

const upcaseFirst = (value: string): string => {
  const [first, ...rest] = graphemes(value);
  return first === undefined ? "" : upcase(first) + Arr.join(rest, "");
};

const humanize = (segment: string): string =>
  upcaseFirst(
    cleanText(Str.replace(stripExtension(uriDecode(segment) ?? segment), /[-_[\]]/g, " ")),
  );

/** `markdown_url/1`: a space, `(` and `)` would end the Markdown link. */
const markdownUrl = (url: string): string =>
  Str.replaceAll(Str.replaceAll(Str.replaceAll(url, " ", "+"), "(", "%28"), ")", "%29");

interface Link {
  readonly url: string;
  readonly segments: ReadonlyArray<string>;
}

interface Section {
  /** `null` is the section of the top-level pages. */
  readonly key: string | null;
  readonly links: ReadonlyArray<Link>;
}

const sectionKey = (link: Link): string | null =>
  link.segments.length === 1 ? null : (link.segments[0] ?? "");

const sectionText = (section: Section, pagesLabel: string): string => {
  const heading = section.key === null ? pagesLabel : humanize(section.key);
  const items = Arr.map(
    section.links,
    (link) =>
      `- [${humanize(link.segments[link.segments.length - 1] ?? "")}](${markdownUrl(link.url)})`,
  );
  return `## ${heading}\n\n${Arr.join(items, "\n")}\n`;
};

/**
 * `draft_sections/2`: groups page URLs into llms.txt sections. URLs one level
 * deep go to the `pagesLabel` section. Deeper URLs go to a section named
 * after their first path segment. The site root is left out, because the H1
 * already names it. The pages section comes first, then the sections in the
 * order of their first link.
 */
export const draftSections = (urls: ReadonlyArray<string>, pagesLabel: string): string => {
  const groups = new Map<string | null, Array<Link>>();
  for (const url of urls) {
    const link: Link = { url, segments: pathSegments(url) };
    if (link.segments.length > 0) {
      const key = sectionKey(link);
      groups.set(key, [...(groups.get(key) ?? []), link]);
    }
  }
  const sections: ReadonlyArray<Section> = Arr.map([...groups.entries()], ([key, links]) => ({
    key,
    links,
  }));
  const ordered = [
    ...Arr.filter(sections, (section) => section.key === null),
    ...Arr.filter(sections, (section) => section.key !== null),
  ];
  return Arr.join(
    Arr.map(ordered, (section) => sectionText(section, pagesLabel)),
    "\n",
  );
};

const metaContent = (document: ReadonlyArray<HtmlNode>, selector: string): string | undefined =>
  Option.getOrUndefined(
    Arr.findFirst(
      Arr.map(attributeOf(document, selector, "content"), cleanText),
      (value) => value !== "",
    ),
  );

/** `first_title_part/1`: the title up to the first separator. */
const firstTitlePart = (title: string): string | undefined => {
  if (title === "") {
    return undefined;
  }
  const cut = Arr.reduce(titleSeparators, title.length, (first, separator) => {
    const index = Option.getOrElse(Str.indexOf(separator)(title), () => first);
    return Math.min(index, first);
  });
  return slice(trim(Str.slice(title, 0, cut)), 0, fieldLimits.name);
};

const siteName = (document: ReadonlyArray<HtmlNode>): string | undefined =>
  metaContent(document, 'meta[property="og:site_name"]') ??
  firstTitlePart(cleanText(text(find(document, "head title"))));

const siteSummary = (document: ReadonlyArray<HtmlNode>): string =>
  slice(
    metaContent(document, 'meta[name="description"]') ??
      metaContent(document, 'meta[property="og:description"]') ??
      "",
    0,
    fieldLimits.summary,
  );

/** An existing `/llms.txt` of the site. `valid` is the verdict of checkpoint 1.4. */
export interface ExistingLlmsTxt {
  readonly url: string;
  /** The first 64 KiB of the file, valid UTF-8, without trailing whitespace. */
  readonly body: string;
  readonly valid: boolean;
}

export interface Draft {
  /** The origin after redirects. */
  readonly baseUrl: string;
  readonly fields: Fields;
  readonly sitemapUrl: string | null;
  readonly linkCount: number;
  readonly existing: ExistingLlmsTxt | null;
}

/** `binary_slice(body, 0, 64 KiB)`, then valid UTF-8: a cut through a character gives U+FFFD. */
const firstBytes = (body: string, maxBytes: number): string => {
  const bytes = encodeUtf8(body);
  return bytes.length <= maxBytes ? body : sanitizeUtf8(bytes.subarray(0, maxBytes));
};

const existingLlmsTxt = (
  baseUrl: string,
  fetches: ToolFetches,
): Effect.Effect<ExistingLlmsTxt | null, RequestBudgetExceeded> => {
  const url = `${baseUrl}/llms.txt`;
  return Effect.map(fetches.textSameOrigin(url), (result) => {
    if (Result.isFailure(result) || result.success.status !== 200) {
      return null;
    }
    const body = result.success.body;
    if (trim(body) === "" || isHtmlDocument(body)) {
      return null;
    }
    return {
      url,
      body: trimTrailing(firstBytes(body, maxExistingBytes)),
      valid: validLlmsTxt(baseUrl, url, { ok: true, value: result.success }),
    };
  });
};

const robotsBody = (
  baseUrl: string,
  fetches: ToolFetches,
): Effect.Effect<string | null, RequestBudgetExceeded> =>
  Effect.map(fetches.textSameOrigin(`${baseUrl}/robots.txt`), (result) =>
    Result.isSuccess(result) &&
    result.success.status === 200 &&
    !isHtmlDocument(result.success.body)
      ? result.success.body
      : null,
  );

/** One sitemap: its same-origin page URLs, or the children of an index. */
type SitemapRead =
  | { readonly kind: "links"; readonly links: ReadonlyArray<string> }
  | { readonly kind: "index"; readonly children: ReadonlyArray<string> };

const noLinks: SitemapRead = { kind: "links", links: [] };

/** Reads one same-origin sitemap. A failed request or parse gives no links. */
const fetchSitemap = (
  baseUrl: string,
  url: string,
  fetches: ToolFetches,
): Effect.Effect<SitemapRead, RequestBudgetExceeded> => {
  if (!sameOrigin(baseUrl, url)) {
    return Effect.succeed(noLinks);
  }
  return Effect.map(fetches.textSameOrigin(url), (result): SitemapRead => {
    if (Result.isFailure(result) || result.success.status !== 200) {
      return noLinks;
    }
    const parsed = parseSitemap(result.success.body);
    if (!parsed.ok) {
      return noLinks;
    }
    const sitemap = parsed.sitemap;
    return sitemap.kind === "urlset"
      ? {
          kind: "links",
          links: Arr.filter(
            Arr.map(sitemap.entries, (entry) => entry.loc),
            (loc) => sameOrigin(baseUrl, loc),
          ),
        }
      : { kind: "index", children: sitemap.children };
  });
};

/**
 * `read_sitemap/4`: the same-origin page URLs of one sitemap. An index adds
 * the links of its first 2 same-origin children. A child index adds nothing.
 */
const readSitemap = (
  baseUrl: string,
  url: string,
  fetches: ToolFetches,
): Effect.Effect<ReadonlyArray<string>, RequestBudgetExceeded> =>
  Effect.flatMap(fetchSitemap(baseUrl, url, fetches), (read) => {
    if (read.kind === "links") {
      return Effect.succeed(read.links);
    }
    const children = Arr.take(
      Arr.filter(read.children, (child) => sameOrigin(baseUrl, child)),
      maxChildSitemaps,
    );
    return Effect.map(
      Effect.forEach(children, (child) =>
        Effect.map(fetchSitemap(baseUrl, child, fetches), (childRead) =>
          childRead.kind === "links" ? childRead.links : [],
        ),
      ),
      Arr.flatten,
    );
  });

/** `sitemap_links/2`: the first sitemap candidate that gives links, and its links. */
const sitemapLinks = (
  baseUrl: string,
  fetches: ToolFetches,
): Effect.Effect<
  { readonly url: string | null; readonly links: ReadonlyArray<string> },
  RequestBudgetExceeded
> =>
  Effect.gen(function* () {
    const robots = yield* robotsBody(baseUrl, fetches);
    const candidates = Arr.take(sitemapUrls(baseUrl, robots), maxSitemapCandidates);
    for (const url of candidates) {
      const links = yield* readSitemap(baseUrl, url, fetches);
      if (links.length > 0) {
        return { url, links };
      }
    }
    return { url: null, links: [] };
  });

const buildDraft = (
  baseUrl: string,
  html: string,
  target: Target,
  pagesLabel: string,
  fetches: ToolFetches,
): Effect.Effect<Draft, RequestBudgetExceeded> =>
  Effect.gen(function* () {
    const document = parseDocument(html);
    const sitemap = yield* sitemapLinks(baseUrl, fetches);
    const links = Arr.take(
      Arr.filter(Arr.dedupe(sitemap.links), (link) => pathSegments(link).length > 0),
      maxLinks,
    );
    const existing = yield* existingLlmsTxt(baseUrl, fetches);
    return {
      baseUrl,
      fields: {
        name: siteName(document) ?? target.domain,
        summary: siteSummary(document),
        details: "",
        sections: draftSections(links, pagesLabel),
      },
      sitemapUrl: sitemap.url,
      linkCount: links.length,
      existing,
    };
  });

/**
 * `draft/3`: reads the homepage, an existing `/llms.txt` and the sitemap, and
 * returns prefilled fields. `pagesLabel` names the section of top-level pages.
 */
export const draft = (
  target: Target,
  pagesLabel = "Pages",
): Effect.Effect<
  Draft,
  Unreachable | UnexpectedStatus | ToolTimeout | RequestBudgetExceeded,
  Fetcher
> =>
  withToolBudget(draftBudget, (fetches) =>
    Effect.gen(function* () {
      const page = yield* okPage(yield* fetches.page(target.origin));
      const baseUrl = extractBaseUrl(page.final_url === "" ? target.origin : page.final_url);
      return yield* buildDraft(baseUrl, page.body, target, pagesLabel, fetches);
    }),
  );
