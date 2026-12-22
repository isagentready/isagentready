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

/** The host without `www.` and without the dot of the DNS root. */
const bareHost = (host: string): string => Str.replace(/^www\.|\.$/gu, "")(host);

/** The names of a step that a visitor takes before a site: a login or a question for consent. */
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
]);

/** The complete words of a name, and the name without separators: `sign-in` also gives `signin`. */
const wordsOf = (name: string): ReadonlyArray<string> => [
  ...Str.split(name, /[^a-z0-9]+/u),
  Str.replace(/[-_]/gu, "")(name),
];

/**
 * The URL names a login or a consent step, in its path or in a subdomain.
 * Only complete words count: `/accessories` holds `sso` and is a shop. The
 * domain itself does not count, because it can be a brand name.
 */
const isStep = (url: URL): boolean =>
  Arr.some(
    [
      ...Str.split(Str.toLowerCase(url.pathname), "/"),
      ...Arr.dropRight(Str.split(bareHost(url.hostname), "."), 2),
    ],
    (name) => Arr.some(wordsOf(name), (word) => stepNames.has(word)),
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
        returnsTo(target, host, isStep(target) ? stepParameters : returnParameters, steps - 1))
    );
  });

/**
 * The host of the page that stands before the scanned site, or `undefined`
 * when the final URL is the site or its new address. All must hold: the page
 * is on another site, its URL names a login or a consent step, and a return
 * parameter leads to the scanned host.
 */
export const interstitialHost = (requestedUrl: string, finalUrl: string): string | undefined => {
  const requested = URL.parse(requestedUrl);
  const final = URL.parse(finalUrl);
  return requested !== null &&
    final !== null &&
    siteLabels(requested.hostname) !== siteLabels(final.hostname) &&
    isStep(final) &&
    returnsTo(final, bareHost(requested.hostname), returnParameters, stepLimit)
    ? final.hostname
    : undefined;
};
