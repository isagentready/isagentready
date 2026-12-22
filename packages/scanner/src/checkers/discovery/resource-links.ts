/**
 * Port of `Discovery.ResourceLinks`: bounded discovery links from the page
 * that an agent has already fetched.
 */
import * as Arr from "effect/Array";
import { byteSize, downcase, splitWords, trim } from "../../elixir.ts";
import type { Headers } from "../../fetcher.ts";
import { type HtmlElement, parseDocument } from "../../html/parser.ts";
import { documentBaseUrl, resolveUrlAttribute } from "../../html/document-url.ts";
import { filterOut, find, getAttribute } from "../../html/query.ts";
import { type LinkValue, linksFromHeaders } from "../../link-header.ts";
import { sameOrigin } from "../../origin.ts";
import { mergeUri, newUri, uriToString } from "../../uri.ts";

const maxEntries = 100;
const maxUrlBytes = 2_048;

export type LinkSource = "http_header" | "html_head" | "html";

export interface ResourceLink {
  readonly target: string;
  readonly rels: ReadonlyArray<string>;
  readonly params: ReadonlyMap<string, LinkValue>;
  readonly anchor: LinkValue | undefined;
  readonly source: LinkSource;
}

const htmlEntry = (
  element: HtmlElement,
  source: LinkSource,
  hrefOf: (href: string) => string,
): ResourceLink => ({
  target: hrefOf(getAttribute(element, "href") ?? ""),
  rels: splitWords(downcase(getAttribute(element, "rel") ?? "")),
  params: new Map([["type", getAttribute(element, "type") ?? ""]]),
  anchor: undefined,
  source,
});

/**
 * `entries/2`: the RFC 8288 links of the headers, then the `link` elements
 * of the head, then the other `a` and `link` elements, at most 100 in all.
 *
 * For a page target, `browserUrl` is the URL of the page. The target of an
 * element is then the URL that a browser opens: it resolves against the base
 * element, and an element inside a `<template>` does not count. A header link
 * resolves against the page itself (RFC 8288).
 */
export const resourceLinks = (
  html: string,
  headers: Headers,
  browserUrl?: string,
): ReadonlyArray<ResourceLink> => {
  const headerLinks = Arr.map(
    linksFromHeaders(headers, { maxEntries }).slice(0, maxEntries),
    (link): ResourceLink => ({ ...link, source: "http_header" }),
  );
  const parsed = parseDocument(html);
  const document = browserUrl === undefined ? parsed : filterOut(parsed, "template");
  const baseUrl = browserUrl === undefined ? undefined : documentBaseUrl(document, browserUrl);
  const hrefOf = (href: string): string =>
    baseUrl === undefined ? href : (resolveUrlAttribute(href, baseUrl)?.href ?? "");
  const headElements = find(document, "head link[href]");
  const inHead = new Set(headElements);
  const otherElements = Arr.filter(
    find(document, "a[href], link[href]"),
    (element) => !inHead.has(element),
  );
  return [
    ...headerLinks,
    ...Arr.map(headElements, (element) => htmlEntry(element, "html_head", hrefOf)),
    ...Arr.map(otherElements, (element) => htmlEntry(element, "html", hrefOf)),
  ].slice(0, maxEntries);
};

/**
 * `resolve/2`: the absolute same-origin URL of a link without credentials,
 * a fragment or an anchor, or `undefined`.
 */
export const resolveResourceLink = (pageUrl: string, link: ResourceLink): string | undefined => {
  if (
    link.anchor !== undefined ||
    byteSize(link.target) > maxUrlBytes ||
    trim(link.target) === ""
  ) {
    return undefined;
  }
  const target = newUri(link.target);
  const page = newUri(pageUrl);
  if (!target.ok || target.uri.userinfo !== undefined || !page.ok) {
    return undefined;
  }
  const resolved = mergeUri(page.uri, target.uri);
  if (
    resolved === undefined ||
    (resolved.scheme !== "http" && resolved.scheme !== "https") ||
    !sameOrigin(pageUrl, resolved)
  ) {
    return undefined;
  }
  return uriToString({ ...resolved, fragment: undefined });
};
