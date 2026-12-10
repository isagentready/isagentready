/** Favicon helpers. Favicons come from the `/favicon/:domain` proxy of the site, not from a third party. */

/** The URL of the favicon proxy for a domain. */
const faviconUrl = (domain: string): string => `/favicon/${encodeURIComponent(domain)}`;

/**
 * Lower-case rule of `Website.changeset/2` (`String.downcase/1`).
 * JavaScript `toLowerCase()` maps a final capital sigma to U+03C2 instead of U+03C3.
 */
const downcase = (value: string): string =>
  value.includes("\u03a3")
    ? value.replaceAll("\u03a3", "\u03c3").toLowerCase()
    : value.toLowerCase();

/** Decodes valid `%XX` byte escapes in a host without throwing on malformed sequences. */
const decodePercent = (value: string): string => {
  if (!value.includes("%")) {
    return value;
  }
  const bytes: Array<number> = [];
  const encoder = new TextEncoder();
  for (let index = 0; index < value.length;) {
    if (value[index] === "%" && /^[0-9a-f]{2}/i.test(value.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(value.slice(index + 1, index + 3), 16));
      index += 3;
    } else {
      const codePoint = value.codePointAt(index) ?? 0;
      const char = String.fromCodePoint(codePoint);
      bytes.push(...encoder.encode(char));
      index += char.length;
    }
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
};

/** IDNA label separators: ASCII dot and its three Unicode equivalents (UTS #46). */
const DOT_CLASS = "[.。\uFF0E\uFF61]";
const LEADING_DOT = new RegExp(`^${DOT_CLASS}`, "u");
const TRAILING_DOT = new RegExp(`${DOT_CLASS}$`, "u");
const DOUBLE_DOT = new RegExp(`${DOT_CLASS}{2}`, "u");
const TLD = new RegExp(`${DOT_CLASS}(?:(?:\\p{L}\\p{M}*){2,}|xn--[a-z0-9]+)$`, "u");

/** The clean domain of a URL that a person types, or null. The top-level domain has at least two letters. */
export const extractDomain = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (trimmed === "" || !URL.canParse(url)) {
    return null;
  }
  const authority = url.replace(/^https?:\/\//i, "").split(/[/?#\\]/, 1)[0] ?? "";
  const hostWithPort = authority.slice(authority.lastIndexOf("@") + 1);
  if (hostWithPort.startsWith("[")) {
    return null;
  }
  const rawHost = decodePercent(hostWithPort.split(":", 1)[0] ?? "");
  const clean = downcase(rawHost)
    .replace(/^(?:www\.)+/, "")
    .replace(TRAILING_DOT, "");
  if (clean === "" || /\s/u.test(clean) || LEADING_DOT.test(clean) || DOUBLE_DOT.test(clean)) {
    return null;
  }
  return TLD.test(clean) ? clean : null;
};

/** Loads a favicon into an image. The proxy answers 204 without an icon, which is an error for the image. */
export const loadFavicon = (
  image: HTMLImageElement,
  domain: string,
  callbacks: { readonly onSuccess?: () => void; readonly onError?: () => void } = {},
): void => {
  // One handler at a time: a new load replaces the callbacks of the previous one.
  image.onload = () => callbacks.onSuccess?.();
  image.onerror = () => callbacks.onError?.();
  image.src = faviconUrl(domain);
};
