/**
 * The canonical form of a host. The WHATWG URL parser maps the host once to
 * its ASCII form (UTS 46, lower case, canonical IPv4 and IPv6). Each check
 * and the website domain use that ASCII form only.
 */
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import {
  domainOfAscii,
  hyphenSafeLabel,
  validDnsHost,
  whatwgHostname,
} from "@isagentready/report/dns-host";
import { canonicalSiteDomain, siteDomain } from "@isagentready/scanner/site-domain";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const FORBIDDEN_HOST_CHAR = /[\p{Cc}\s/?#@:\\[\]%_]/u;
const NON_ASCII_LABEL_SEPARATOR = /[。\uFF0E\uFF61]/u;
const LABEL_SEPARATOR = /[.。\uFF0E\uFF61]/u;
// A Unicode form of a 253-byte ASCII host can take more UTF-16 code units.
const MAX_INPUT_LENGTH = 2048;
const TRAILING_LABEL_SEPARATOR = /[.。\uFF0E\uFF61]$/u;

const isPrivateAddress = (text: string): boolean => {
  const address = parseAddress(text);
  return address !== undefined && !globallyRoutable(address);
};

const isLocalName = (ascii: string): boolean =>
  ascii === "localhost" || Str.endsWith(ascii, ".localhost");

/**
 * The class of a host:
 *
 * - `Public`: a public DNS name or IPv4 address. `ascii` is the canonical
 *   ASCII host. `domain` is the website domain: `ascii` with each `xn--`
 *   label decoded to Unicode.
 * - `Private`: a local name or an IP address outside the public ranges.
 * - `Invalid`: any other host.
 */
type CanonicalHost =
  | { readonly _tag: "Public"; readonly ascii: string; readonly domain: string }
  | { readonly _tag: "Private" }
  | { readonly _tag: "Invalid" };

const INVALID: CanonicalHost = { _tag: "Invalid" };
const PRIVATE: CanonicalHost = { _tag: "Private" };

/** An IPv6 literal is private or invalid: the scanner does not scan IPv6 literals. */
const bracketedHost = (host: string): CanonicalHost => {
  if (!/^\[[^[\]]*\]$/u.test(host)) {
    return INVALID;
  }
  return Option.match(whatwgHostname(host), {
    onNone: () => INVALID,
    onSome: (hostname) => (isPrivateAddress(Str.slice(hostname, 1, -1)) ? PRIVATE : INVALID),
  });
};

const classifyAscii = (ascii: string): CanonicalHost =>
  isLocalName(ascii) || isPrivateAddress(ascii)
    ? PRIVATE
    : Option.match(domainOfAscii(ascii), {
        onNone: () => INVALID,
        onSome: (domain) => ({ _tag: "Public", ascii, domain }),
      });

/**
 * Classifies a host from a URL authority. The function lowers the case
 * (`String.downcase/1`), removes the leading `www.` labels and one trailing
 * dot, and maps the host to ASCII with the WHATWG URL parser. The private
 * check and the website domain use only that ASCII form.
 */
export const canonicalHost = (host: string): CanonicalHost => {
  if (Str.startsWith(host, "[")) {
    return bracketedHost(host);
  }
  const site = canonicalSiteDomain(host);
  if (
    site === "" ||
    site.length > MAX_INPUT_LENGTH ||
    // `canonicalSiteDomain` removes one trailing dot, so a dot here is a second one.
    TRAILING_LABEL_SEPARATOR.test(site) ||
    FORBIDDEN_HOST_CHAR.test(site) ||
    NON_ASCII_LABEL_SEPARATOR.test(site)
  ) {
    return INVALID;
  }
  return Option.match(whatwgHostname(site), {
    onNone: () => INVALID,
    // A mapped form such as a full-width `ｗｗｗ.` label becomes `www.` only after the mapping.
    onSome: (hostname) => classifyAscii(siteDomain(hostname)),
  });
};

/**
 * The ASCII (punycode) host of a lowercase Unicode or ASCII domain, or `None`
 * when the host is invalid for DNS and favicon lookups. The favicon route uses
 * this lookup for stored website rows, so it keeps `www.` labels and accepts
 * each IDNA label separator.
 */
export const toAsciiHost = (domain: string): Option.Option<string> => {
  if (domain.length > MAX_INPUT_LENGTH || FORBIDDEN_HOST_CHAR.test(domain)) {
    return Option.none();
  }
  const labels = Str.split(domain, LABEL_SEPARATOR);
  if (labels.length < 2 || !Arr.every(labels, (label) => label !== "" && hyphenSafeLabel(label))) {
    return Option.none();
  }
  return Option.filter(whatwgHostname(domain), validDnsHost);
};
