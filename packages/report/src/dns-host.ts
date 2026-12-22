/**
 * The ASCII form and the Unicode form of a DNS host. The scan target of the
 * API makes a website domain with these rules, and the reader of a stored
 * page scan checks a domain with them. The browser loads this module, so it
 * must not import `effect/Schema`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const ASCII_DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/u;
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/u;
const MAX_HOST_LENGTH = 253;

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
export const whatwgHostname = (host: string): Option.Option<string> =>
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

export const validDnsHost = (ascii: string): boolean =>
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
export const hyphenSafeLabel = (label: string): boolean =>
  !Str.startsWith(label, "-") && !Str.endsWith(label, "-");

/**
 * The website domain of a host in the ASCII form of the URL parser: the host
 * itself for an IPv4 literal, else each `xn--` label decoded to Unicode.
 * `None` for a host that is no valid DNS name.
 */
export const domainOfAscii = (ascii: string): Option.Option<string> => {
  if (IPV4_LITERAL.test(ascii)) {
    return Option.some(ascii);
  }
  return Option.liftPredicate(ascii, validDnsHost).pipe(
    Option.map(unicodeHost),
    Option.filter((domain) => Arr.every(Str.split(domain, "."), hyphenSafeLabel)),
  );
};
