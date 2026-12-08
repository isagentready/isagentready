/**
 * Bounds for text from a fetched site. A page renders site text through
 * React, so markup stays text. These helpers also stop text that misleads:
 * control characters and bidirectional overrides become U+FFFD, and a value
 * over its limit ends in an ellipsis. Lists show their first items only.
 */

/**
 * C0 and C1 control characters (without tab, line feed and carriage return),
 * the Arabic letter mark, the directional marks, the embeddings and
 * overrides (U+202A to U+202E) and the isolates (U+2066 to U+2069).
 */
const unsafeRanges: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
  [0x06_1c, 0x06_1c],
  [0x20_0e, 0x20_0f],
  [0x20_2a, 0x20_2e],
  [0x20_66, 0x20_69],
];

const unsafeCodePoint = (code: number): boolean =>
  unsafeRanges.some(([from, to]) => code >= from && code <= to);

/** The character that stands in for an unsafe one. */
const replacement = String.fromCodePoint(0xff_fd);

/** The longest site value that a page shows on one line, in code points. */
export const maxInlineLength = 300;

/** The most items of a list of site values that a page shows. */
const maxListItems = 100;

/** Site text, safe to show: control and direction characters replaced, at most `max` code points. */
export const displayText = (value: string, max: number = maxInlineLength): string => {
  const points = Array.from(value, (point) =>
    unsafeCodePoint(point.codePointAt(0) ?? 0) ? replacement : point,
  );
  return points.length > max ? `${points.slice(0, max).join("")}…` : points.join("");
};

/** The first `maxListItems` items and the count of the rest. */
export const boundedList = <A>(
  items: ReadonlyArray<A>,
  max: number = maxListItems,
): { readonly shown: ReadonlyArray<A>; readonly hidden: number } => ({
  shown: items.slice(0, max),
  hidden: Math.max(items.length - max, 0),
});

/**
 * The host of a domain or URL that a visitor entered, in lower case, as
 * `Target.parse/1` takes it from `URI.parse/1`: without the scheme, the
 * credentials, the port and the path. An internationalized name stays as
 * entered (`new URL` would give punycode).
 */
export const inputHost = (input: string): string => {
  const rest = input.trim().replace(/^https?:\/\//i, "");
  const authority = rest.split(/[/?#]/)[0] ?? "";
  const hostAndPort = authority.slice(authority.lastIndexOf("@") + 1);
  const host = hostAndPort.startsWith("[")
    ? hostAndPort.slice(1, Math.max(hostAndPort.indexOf("]"), 1))
    : (hostAndPort.split(":")[0] ?? "");
  return host.toLowerCase();
};

/** A host that the scan form takes: a name with a dot, not an IPv6 address. */
const scannableHost = (host: string): boolean => /^[^\s/:[\]]+\.[^\s/:[\]]+$/.test(host);

/**
 * The domain of the scan call to action: the host of the final URL of a tool
 * result, without `www.`, so the button names the shown result, also after a
 * redirect to another domain. When the scan form refuses that host (an IPv6
 * address), the domain of the submitted input stays.
 */
export const scanDomainOf = (finalUrl: string, submitted: string): string => {
  const final = inputHost(finalUrl).replace(/^www\./, "");
  return scannableHost(final) ? final : inputHost(submitted).replace(/^www\./, "");
};
