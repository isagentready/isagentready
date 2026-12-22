/**
 * A homepage that answers with a page of another site: a consent wall or the
 * login of a host. The redirect gives the scanned site as return address, so
 * the visitor comes back after the step. A move to a new domain does not.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { origin, sameSite } from "./origin.ts";

/**
 * The query parameters that hold a return address, in lower case and without
 * separators. A name that can hold the source of a visit (`from`, `ref`,
 * `url`) is not in the list: a move to a new domain can carry the old address.
 */
const returnParameters: ReadonlySet<string> = new Set([
  "back",
  "backurl",
  "callback",
  "callbackurl",
  "continue",
  "continueurl",
  "dest",
  "destination",
  "goto",
  "next",
  "nexturl",
  "redirect",
  "redirectto",
  "redirecturi",
  "redirecturl",
  "return",
  "returnto",
  "returnuri",
  "returnurl",
  "targeturl",
]);

/** The host of each absolute HTTP(S) URL in a text. */
const urlHost = /https?:\/\/([^\s"'<>\\/?#&:@%]+)(?=[/?#&:]|$)/giu;

/** A URL in a parameter can hold a URL in a parameter: each level adds one encoding. */
const decodeLevels = 3;

const withoutWww = (host: string): string => Str.replace(/^www\./u, "")(Str.toLowerCase(host));

/** The percent-decoded text. An invalid escape becomes a replacement character and does not fail. */
const decoded = (text: string): string =>
  new URLSearchParams(`value=${Str.replace(/&/gu, "%26")(text)}`).get("value") ?? "";

const namesHost = (value: string, host: string, levels: number): boolean =>
  Arr.some([...Str.matchAll(urlHost)(value)], (match) => withoutWww(match[1] ?? "") === host) ||
  (levels > 0 && Str.includes("%")(value) && namesHost(decoded(value), host, levels - 1));

/**
 * The host of the page that stands before the scanned site, or `undefined`
 * when the final URL is the site or its new address. All must hold: the page
 * is on another site, it is not the root page of that site, and a return
 * parameter holds a URL of the scanned host.
 */
export const interstitialHost = (requestedUrl: string, finalUrl: string): string | undefined => {
  const requested = origin(requestedUrl);
  const final = origin(finalUrl);
  const parsed = URL.parse(finalUrl);
  if (
    requested === undefined ||
    final === undefined ||
    parsed === null ||
    parsed.pathname === "/" ||
    sameSite(requestedUrl, finalUrl)
  ) {
    return undefined;
  }
  const host = withoutWww(requested.host);
  return Arr.some(
    [...parsed.searchParams],
    ([name, value]) =>
      returnParameters.has(Str.replace(/[-_.]/gu, "")(Str.toLowerCase(name))) &&
      namesHost(value, host, decodeLevels),
  )
    ? final.host
    : undefined;
};
