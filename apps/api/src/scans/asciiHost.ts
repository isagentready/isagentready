/**
 * The canonical form of a host. The WHATWG URL parser maps the host once to
 * its ASCII form (UTS 46, lower case, canonical IPv4 and IPv6). Each check
 * and the website domain use that ASCII form only.
 */
import { globallyRoutable } from "@isagentready/outbound-transport/address-policy";
import { parseAddress } from "@isagentready/outbound-transport/ip-address";
import { canonicalSiteDomain, siteDomain } from "@isagentready/scanner/site-domain";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const ASCII_DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/u;
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/u;
const FORBIDDEN_HOST_CHAR = /[\p{Cc}\s/?#@:\\[\]%_]/u;
const NON_ASCII_LABEL_SEPARATOR = /[。\uFF0E\uFF61]/u;
const LABEL_SEPARATOR = /[.。\uFF0E\uFF61]/u;
const MAX_HOST_LENGTH = 253;
// A Unicode form of a 253-byte ASCII host can take more UTF-16 code units.
const MAX_INPUT_LENGTH = 2048;
const TRAILING_LABEL_SEPARATOR = /[.。\uFF0E\uFF61]$/u;

const PUNYCODE_BASE = 36;
const PUNYCODE_TMIN = 1;
const PUNYCODE_TMAX = 26;
const PUNYCODE_SKEW = 38;
const PUNYCODE_DAMP = 700;
const PUNYCODE_INITIAL_BIAS = 72;
const PUNYCODE_INITIAL_N = 128;
const PUNYCODE_MAX_INT = 0x7fffffff;

const decodePunycodeDigit = (code: number): number | undefined => {
  if (code >= 0x61 && code <= 0x7a) {
    return code - 0x61;
  }
  if (code >= 0x30 && code <= 0x39) {
    return code - 0x30 + 26;
  }
  return undefined;
};

const adaptPunycodeBias = (delta: number, numPoints: number, firstTime: boolean): number => {
  let d = firstTime ? Math.floor(delta / PUNYCODE_DAMP) : delta >> 1;
  d += Math.floor(d / numPoints);
  let k = 0;
  const threshold = ((PUNYCODE_BASE - PUNYCODE_TMIN) * PUNYCODE_TMAX) >> 1;
  while (d > threshold) {
    d = Math.floor(d / (PUNYCODE_BASE - PUNYCODE_TMIN));
    k += PUNYCODE_BASE;
  }
  return k + Math.floor(((PUNYCODE_BASE - PUNYCODE_TMIN + 1) * d) / (d + PUNYCODE_SKEW));
};

const decodePunycodeDelta = (
  encoded: string,
  start: number,
  initialI: number,
  bias: number,
): Option.Option<{ readonly i: number; readonly next: number }> => {
  let i = initialI;
  let w = 1;
  let index = start;
  for (let k = PUNYCODE_BASE; ; k += PUNYCODE_BASE) {
    const code = Str.charCodeAt(index)(encoded);
    if (Option.isNone(code)) {
      return Option.none();
    }
    const digit = decodePunycodeDigit(code.value);
    index += 1;
    if (digit === undefined || digit > Math.floor((PUNYCODE_MAX_INT - i) / w)) {
      return Option.none();
    }
    i += digit * w;
    const t = k <= bias ? PUNYCODE_TMIN : k >= bias + PUNYCODE_TMAX ? PUNYCODE_TMAX : k - bias;
    if (digit < t) {
      return Option.some({ i, next: index });
    }
    if (w > Math.floor(PUNYCODE_MAX_INT / (PUNYCODE_BASE - t))) {
      return Option.none();
    }
    w *= PUNYCODE_BASE - t;
  }
};

const isValidScalar = (codePoint: number): boolean =>
  codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff);

const extractBasicCodePoints = (
  encoded: string,
  basicEnd: number,
): Option.Option<Array<number>> => {
  const output: Array<number> = [];
  for (let pos = 0; pos < basicEnd; pos += 1) {
    const code = Str.charCodeAt(pos)(encoded);
    if (Option.isNone(code) || code.value >= 0x80) {
      return Option.none();
    }
    output.push(code.value);
  }
  return Option.some(output);
};

/** Decodes an RFC 3492 punycode payload (after `xn--`) to Unicode, or `None` when invalid. */
const decodePunycode = (encoded: string): Option.Option<string> => {
  const basicEnd = Option.getOrElse(Str.lastIndexOf("-")(encoded), () => -1);
  const initial = extractBasicCodePoints(encoded, basicEnd);
  if (Option.isNone(initial)) {
    return Option.none();
  }
  const output = initial.value;
  let n = PUNYCODE_INITIAL_N;
  let i = 0;
  let bias = PUNYCODE_INITIAL_BIAS;
  let index = basicEnd >= 0 ? basicEnd + 1 : 0;
  while (index < encoded.length) {
    const oldI = i;
    const step = decodePunycodeDelta(encoded, index, i, bias);
    if (Option.isNone(step)) {
      return Option.none();
    }
    i = step.value.i;
    index = step.value.next;
    const outLen = output.length + 1;
    bias = adaptPunycodeBias(i - oldI, outLen, oldI === 0);
    const increment = Math.floor(i / outLen);
    if (increment > PUNYCODE_MAX_INT - n) {
      return Option.none();
    }
    n += increment;
    i %= outLen;
    if (!isValidScalar(n)) {
      return Option.none();
    }
    output.splice(i, 0, n);
    i += 1;
  }
  return Option.some(String.fromCodePoint(...output));
};

/**
 * The ASCII hostname that the WHATWG URL parser gives for a host without
 * brackets, or `None` when the parser refuses the host.
 */
const whatwgHostname = (host: string): Option.Option<string> =>
  Option.liftThrowable((value: string) => new URL(`https://${value}`))(host).pipe(
    Option.filter(
      (parsed) =>
        parsed.pathname === "/" &&
        parsed.search === "" &&
        parsed.hash === "" &&
        parsed.port === "" &&
        parsed.username === "" &&
        parsed.password === "",
    ),
    Option.map((parsed) => parsed.hostname),
  );

/**
 * A `xn--` label is valid when its payload decodes to a non-ASCII label that
 * encodes back to the same `xn--` label.
 */
const validPunycodeLabel = (label: string): boolean =>
  !Str.startsWith(label, "xn--") ||
  decodePunycode(Str.slice(label, 4)).pipe(
    Option.filter((unicode) => /\P{ASCII}/u.test(unicode)),
    Option.flatMap((unicode) => whatwgHostname(`${unicode}.invalid`)),
    Option.exists((ascii) => ascii === `${label}.invalid`),
  );

const validDnsHost = (ascii: string): boolean =>
  ascii.length <= MAX_HOST_LENGTH &&
  ASCII_DOMAIN.test(ascii) &&
  Arr.every(Str.split(ascii, "."), validPunycodeLabel);

/** The Unicode form of a valid ASCII host: each `xn--` label decoded. */
export const unicodeHost = (ascii: string): string =>
  Arr.join(
    Arr.map(Str.split(ascii, "."), (label) =>
      Str.startsWith(label, "xn--")
        ? Option.getOrElse(decodePunycode(Str.slice(label, 4)), () => label)
        : label,
    ),
    ".",
  );

/** A Unicode label such as `-bücher` gives an ASCII label without a leading hyphen. */
const hyphenSafeLabel = (label: string): boolean =>
  !Str.startsWith(label, "-") && !Str.endsWith(label, "-");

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

const classifyAscii = (ascii: string): CanonicalHost => {
  if (isLocalName(ascii)) {
    return PRIVATE;
  }
  if (IPV4_LITERAL.test(ascii)) {
    return isPrivateAddress(ascii) ? PRIVATE : { _tag: "Public", ascii, domain: ascii };
  }
  if (!validDnsHost(ascii)) {
    return INVALID;
  }
  const domain = unicodeHost(ascii);
  return Arr.every(Str.split(domain, "."), hyphenSafeLabel)
    ? { _tag: "Public", ascii, domain }
    : INVALID;
};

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
  return whatwgHostname(domain).pipe(
    Option.filter(
      (hostname) =>
        hostname.length <= MAX_HOST_LENGTH &&
        ASCII_DOMAIN.test(hostname) &&
        Arr.every(Str.split(hostname, "."), validPunycodeLabel),
    ),
  );
};
