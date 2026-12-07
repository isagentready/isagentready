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
import { trim } from "../../elixir.ts";
import { robotMatchTarget } from "../../helpers.ts";
import { parseDocument } from "../../html/parser.ts";
import { elementsInOrder, getAttribute } from "../../html/query.ts";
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

/** The homepage path and the paths of its same-origin `<a href>` links, without duplicates. */
export const linkedPaths = (html: string, pageUrl: string): ReadonlyArray<string> => {
  const seen = new Set<string>([robotMatchTarget(pageUrl)]);
  for (const element of elementsInOrder(parseDocument(html))) {
    if (seen.size > maxLinkedPaths) {
      break;
    }
    const href = element.tag === "a" ? getAttribute(element, "href") : undefined;
    const url = href === undefined ? undefined : resolve(pageUrl, href);
    if (url !== undefined && sameOrigin(pageUrl, url)) {
      seen.add(robotMatchTarget(url));
    }
  }
  return Arr.fromIterable(seen);
};
