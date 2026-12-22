/**
 * A homepage that answers with a page of another site: a consent wall or the
 * login of a host. The redirect gives the scanned site as return address, so
 * the visitor comes back after the step. A move to a new domain does not.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";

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
  "done",
  "goto",
  "next",
  "nexturl",
  "redirect",
  "redirectto",
  "redirecturi",
  "redirecturl",
  "relaystate",
  "return",
  "returnto",
  "returnuri",
  "returnurl",
  "targeturl",
]);

/** A return address can go to a step of the same host first, such as `/sso?url=...`. */
const nestedParameters: ReadonlySet<string> = new Set([...returnParameters, "url"]);

/** The most steps on the host of the page before the return to the scanned site. */
const stepLimit = 3;

const withoutWww = (host: string): string => Str.replace(/^www\./u, "")(host);

/**
 * The last two labels of a host. Two hosts with the same labels count as one
 * site. That is wide for a suffix such as `co.uk`, but a page that is wrongly
 * seen as another site removes a correct score, and a missed one does not.
 */
const siteLabels = (host: string): string =>
  Arr.join(Arr.takeRight(Str.split(Str.replace(/\.$/u, "")(host), "."), 2), ".");

const returnsTo = (page: URL, host: string, names: ReadonlySet<string>, steps: number): boolean =>
  Arr.some([...page.searchParams], ([name, value]) => {
    if (!names.has(Str.replace(/[-_.]/gu, "")(Str.toLowerCase(name)))) {
      return false;
    }
    // The base is the origin: an empty value then has no query to read again.
    const target = URL.parse(value, page.origin);
    if (target === null || !/^https?:$/u.test(target.protocol)) {
      return false;
    }
    return (
      withoutWww(target.hostname) === host ||
      (steps > 0 &&
        target.hostname === page.hostname &&
        returnsTo(target, host, nestedParameters, steps - 1))
    );
  });

/**
 * The host of the page that stands before the scanned site, or `undefined`
 * when the final URL is the site or its new address. All must hold: the page
 * is on another site, it is not the root page of that site, and a return
 * parameter leads to the scanned host.
 */
export const interstitialHost = (requestedUrl: string, finalUrl: string): string | undefined => {
  const requested = URL.parse(requestedUrl);
  const final = URL.parse(finalUrl);
  return requested !== null &&
    final !== null &&
    final.pathname !== "/" &&
    siteLabels(requested.hostname) !== siteLabels(final.hostname) &&
    returnsTo(final, withoutWww(requested.hostname), returnParameters, stepLimit)
    ? final.hostname
    : undefined;
};
