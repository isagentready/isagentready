/**
 * The paths that the 1.2 rule of methodology `2027-01` reads: the homepage
 * path and the path of each same-origin link of the homepage, in the form
 * that robots.txt rules match (path and query).
 *
 * A disallowed path counts only when it covers one of these paths. A
 * disallow of a path that the homepage does not link (for example
 * `/wp-admin/`) does not limit what an agent reads from the site.
 */
import * as Arr from "effect/Array";
import type { ScanTarget } from "../../checker.ts";
import { trim } from "../../elixir.ts";
import { robotMatchTarget } from "../../helpers.ts";
import { parseDocument } from "../../html/parser.ts";
import { documentBaseUrl, resolveUrlAttribute } from "../../html/document-url.ts";
import { elementsInOrder, filterOut, getAttribute } from "../../html/query.ts";
import { sameOrigin } from "../../origin.ts";
import { mergeUri, newUri, uriToString } from "../../uri.ts";

/** At most this many links count, so the rule stays bounded on a hostile page. */
export const maxLinkedPaths = 200;

const resolve = (base: string, href: string): string | undefined => {
  const baseUri = newUri(base);
  const target = newUri(trim(href));
  if (!baseUri.ok || !target.ok || target.uri.userinfo !== undefined) {
    return undefined;
  }
  const merged = mergeUri(baseUri.uri, target.uri);
  return merged === undefined ? undefined : uriToString({ ...merged, fragment: undefined });
};

/**
 * The homepage path and the paths of its same-origin `<a href>` links, without
 * duplicates. For the target `page`, a link resolves as in a browser: against
 * the base element, and not inside a `<template>`.
 */
export const linkedPaths = (
  html: string,
  pageUrl: string,
  target: ScanTarget = "site",
): ReadonlyArray<string> => {
  const seen = new Set<string>([robotMatchTarget(pageUrl)]);
  const parsed = parseDocument(html);
  const document = target === "page" ? filterOut(parsed, "template") : parsed;
  const baseUrl = target === "page" ? documentBaseUrl(document, pageUrl) : pageUrl;
  const resolveHref = (href: string): string | undefined =>
    target === "page" ? resolveUrlAttribute(href, baseUrl)?.href : resolve(baseUrl, href);
  for (const element of elementsInOrder(document)) {
    if (seen.size > maxLinkedPaths) {
      break;
    }
    const href = element.tag === "a" ? getAttribute(element, "href") : undefined;
    const url = href === undefined ? undefined : resolveHref(href);
    if (url !== undefined && sameOrigin(pageUrl, url)) {
      seen.add(robotMatchTarget(url));
    }
  }
  return Arr.fromIterable(seen);
};
