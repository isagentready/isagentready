/**
 * A homepage that answers with a page of another site: a consent wall or the
 * login of a host. The redirect gives the scanned site as return address, so
 * the visitor comes back after the step. A move to a new domain does not.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import type { PageResult } from "./fetcher.ts";
import { visibleText } from "./helpers.ts";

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

/**
 * A return address can go to a login step of the same host first, such as
 * `/sso?url=...`. Only there `url` is a return address: `/share?url=...`
 * names the page to share.
 */
const loginStep = /sso|auth|login|signin|consent/iu;
const loginStepParameters: ReadonlySet<string> = new Set([...returnParameters, "url"]);

/** The most steps on the host of the page before the return to the scanned site. */
const stepLimit = 3;

/** A root page, also of a language or a country: the homepage of a site. */
const homePath = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/?)?$/iu;

/**
 * The visible characters from which a page has content of its own. A wall
 * asks one question. In the recorded scans, nine of ten homepages have more
 * text, so the limit protects the score of a new address that keeps a link
 * back in its URL.
 */
const contentLength = 1_000;

/** The host without `www.` and without the dot of the DNS root. */
const bareHost = (host: string): string => Str.replace(/^www\.|\.$/gu, "")(host);

/**
 * The last two labels of a host. Two hosts with the same labels count as one
 * site. That is wide for a suffix such as `co.uk`, but a page that is wrongly
 * seen as another site removes a correct score, and a missed one does not.
 */
const siteLabels = (host: string): string =>
  Arr.join(Arr.takeRight(Str.split(bareHost(host), "."), 2), ".");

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
      bareHost(target.hostname) === host ||
      (steps > 0 &&
        target.hostname === page.hostname &&
        returnsTo(
          target,
          host,
          loginStep.test(target.pathname) ? loginStepParameters : returnParameters,
          steps - 1,
        ))
    );
  });

/**
 * The host of the page that stands before the scanned site, or `undefined`
 * when the final URL is the site or its new address. All must hold: the page
 * is on another site, it is not a homepage of that site, a return parameter
 * leads to the scanned host, and the page has little text.
 */
export const interstitialHost = (
  requestedUrl: string,
  page: Pick<PageResult, "body" | "final_url">,
): string | undefined => {
  const requested = URL.parse(requestedUrl);
  const final = URL.parse(page.final_url);
  return requested !== null &&
    final !== null &&
    !homePath.test(final.pathname) &&
    siteLabels(requested.hostname) !== siteLabels(final.hostname) &&
    returnsTo(final, bareHost(requested.hostname), returnParameters, stepLimit) &&
    visibleText(page.body).length < contentLength
    ? final.hostname
    : undefined;
};
