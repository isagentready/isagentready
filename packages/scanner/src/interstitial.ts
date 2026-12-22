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
 * `url`) or a link back (`back`) is not in the list: a move to a new domain
 * can carry the old address.
 */
const returnParameters: ReadonlySet<string> = new Set([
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

/** Names above a login step, such as `/accounts/login`. In the same form as the step names. */
const entryNames: ReadonlySet<string> = new Set([
  "account",
  "accounts",
  "common",
  "customer",
  "identity",
  "members",
  "session",
  "u",
  "user",
  "users",
]);

/** A language, a language with a country, or a version: `en`, `nl-be`, `v2.0`. */
const localeOrVersion = /^(?:[a-z]{2}(?:-[a-z]{2})?|v?\d+(?:\.\d+)*)$/u;

const decodeSegment = Option.liftThrowable(decodeURIComponent);

/** The parts of a path that say something about the page, as names: `/en/Sign-In.html` gives `signin`. */
const pageNames = (url: URL): ReadonlyArray<string> =>
  Arr.flatMap(Str.split(url.pathname, "/"), (segment) => {
    const part = Str.toLowerCase(Option.getOrElse(decodeSegment(segment), () => segment));
    const name = Str.replace(/\.[a-z0-9]+$|[-_]/gu, "")(part);
    return part === "" || localeOrVersion.test(part) || entryNames.has(name) ? [] : [name];
  });

/**
 * The complete path is a login or a consent step. Another part makes it a
 * page of its own: `/guides/login` is documentation, and `/ethics/consent` an
 * article. A wrong hit removes a correct score, and a missed step does not.
 */
const isStepPath = (url: URL): boolean => {
  const names = pageNames(url);
  return Arr.isReadonlyArrayNonEmpty(names) && Arr.every(names, (name) => stepNames.has(name));
};

/** A suffix with two labels, such as `co.uk`. */
const countrySuffix = /\.(?:ac|co|com|edu|gov|net|org)\.[a-z]{2}$/u;

/**
 * A subdomain is a step, and the path has at most one more part. The domain
 * itself does not count, because it can be a brand name.
 */
const isStepHost = (url: URL): boolean => {
  const host = bareHost(url.hostname);
  const subdomains = Arr.dropRight(Str.split(host, "."), countrySuffix.test(host) ? 3 : 2);
  return (
    Arr.some(subdomains, (label) => stepNames.has(Str.replace(/-/gu, "")(label))) &&
    Arr.filter(pageNames(url), (name) => !stepNames.has(name)).length <= 1
  );
};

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
