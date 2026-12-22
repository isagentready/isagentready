/**
 * A homepage that answers with a page of another site: a consent wall or the
 * login of a host. The redirect gives the scanned site as return address, so
 * the visitor comes back after the step. A move to a new domain does not.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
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

/** The host without `www.` and without the dot of the DNS root. */
const bareHost = (host: string): string => Str.replace(/^www\.|\.$/gu, "")(host);

/**
 * The names of a step that a visitor takes before a site: a login or a
 * question for consent. In lower case and without separators.
 */
const stepNames: ReadonlySet<string> = new Set([
  "auth",
  "authenticate",
  "authentication",
  "authorize",
  "consent",
  "cookieconsent",
  "cookiewall",
  "login",
  "logon",
  "oauth",
  "oauth2",
  "openid",
  "privacygate",
  "saml",
  "saml2",
  "signin",
  "sso",
  "ssoapi",
  "wplogin",
]);

const decodeSegment = Option.liftThrowable(decodeURIComponent);

/** The last part of a path as a step name: `/en/Sign-In.html` gives `signin`. */
const lastName = (pathname: string): string =>
  Arr.findLast(Str.split(pathname, "/"), (segment) => segment !== "").pipe(
    Option.flatMap(decodeSegment),
    Option.map((segment) => Str.replace(/\.[a-z0-9]+$|[-_]/gu, "")(Str.toLowerCase(segment))),
    Option.getOrElse(() => ""),
  );

/**
 * The path of the URL ends at a login or a consent step. Only the complete
 * name counts: `/informed-consent` is an article, and `/accessories` a shop.
 */
const isStepPath = (url: URL): boolean => stepNames.has(lastName(url.pathname));

/** A subdomain is a step. The domain itself does not count, because it can be a brand name. */
const isStepHost = (url: URL): boolean =>
  Arr.some(Arr.dropRight(Str.split(bareHost(url.hostname), "."), 2), (label) =>
    stepNames.has(Str.replace(/-/gu, "")(label)),
  );

/**
 * A return address can go to a step of the same host first, such as
 * `/sso?url=...`. Only there `url` is a return address: `/share?url=...`
 * names the page to share.
 */
const stepParameters: ReadonlySet<string> = new Set([...returnParameters, "url"]);

/** The most steps on the host of the page before the return to the scanned site. */
const stepLimit = 3;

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
        returnsTo(target, host, isStepPath(target) ? stepParameters : returnParameters, steps - 1))
    );
  });

/**
 * The host of the page that stands before the scanned site, or `undefined`
 * when the final URL is the site or its new address. All must hold: the page
 * is on another site, its URL is a login or a consent step, and a return
 * parameter leads to the scanned host.
 */
export const interstitialHost = (requestedUrl: string, finalUrl: string): string | undefined => {
  const requested = URL.parse(requestedUrl);
  const final = URL.parse(finalUrl);
  return requested !== null &&
    final !== null &&
    siteLabels(requested.hostname) !== siteLabels(final.hostname) &&
    (isStepPath(final) || isStepHost(final)) &&
    returnsTo(final, bareHost(requested.hostname), returnParameters, stepLimit)
    ? final.hostname
    : undefined;
};
