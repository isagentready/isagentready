/**
 * Converts a lowercase Unicode or ASCII domain to its ASCII (punycode) host,
 * or `None` when the host is invalid for DNS and favicon lookups.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

const ASCII_DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/u;
const FORBIDDEN_HOST_CHAR = /[\p{Cc}\s/?#@:\\[\]%_]/u;
const LABEL_SEPARATOR = /[.。\uFF0E\uFF61]/u;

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

const canonicalizeLabel = (domainLabel: string, asciiLabel: string): Option.Option<string> => {
  if (domainLabel === asciiLabel) {
    return Option.some(domainLabel);
  }
  if (Str.startsWith(asciiLabel, "xn--")) {
    return decodePunycode(Str.slice(asciiLabel, 4));
  }
  return Option.some(asciiLabel);
};

/**
 * Normalizes non-canonical IDNA labels (such as full-width Latin characters,
 * soft hyphens, or NFD sequences) to their canonical UTS 46 form, while keeping
 * canonical Unicode IDNs and explicit ASCII punycode labels intact.
 */
export const canonicalizeIdnaDomain = (
  domain: string,
  asciiHost: string,
): Option.Option<string> => {
  const domainLabels = Str.split(domain, ".");
  const asciiLabels = Str.split(asciiHost, ".");
  if (domainLabels.length !== asciiLabels.length) {
    return Option.some(asciiHost);
  }
  return Option.all(
    Arr.map(domainLabels, (label, index) => canonicalizeLabel(label, asciiLabels[index] ?? "")),
  ).pipe(Option.map((labels) => Arr.join(labels, ".")));
};

/** The ASCII (punycode) host of a lowercase Unicode or ASCII domain, or `None`. */
export const toAsciiHost = (domain: string): Option.Option<string> => {
  if (domain.length > 253 || FORBIDDEN_HOST_CHAR.test(domain)) {
    return Option.none();
  }
  const labels = Str.split(domain, LABEL_SEPARATOR);
  if (
    labels.length < 2 ||
    !Arr.every(
      labels,
      (label) => label !== "" && !Str.startsWith(label, "-") && !Str.endsWith(label, "-"),
    )
  ) {
    return Option.none();
  }
  return Option.liftThrowable((host: string) => new URL(`https://${host}`))(domain).pipe(
    Option.filter(
      (parsed) =>
        parsed.pathname === "/" &&
        parsed.search === "" &&
        parsed.hash === "" &&
        parsed.port === "" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.hostname.length <= 253 &&
        ASCII_DOMAIN.test(parsed.hostname),
    ),
    Option.map((parsed) => parsed.hostname),
  );
};
