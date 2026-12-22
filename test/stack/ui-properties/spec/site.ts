/**
 * Separates the pages of the website from the pages of other origins. A click can open a page of
 * another origin, for example when the layout moves and an external link gets the click. Bombadil
 * then goes back, but it first checks the properties in that state. This module imports nothing,
 * because the extractors of the specification run it in the page.
 */

/**
 * The origin of an `http` or `https` URL. `null` for another URL, such as `about:blank`. Only an
 * extractor can call this function: the runtime of Bombadil has no `URL`.
 */
export const originOf = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:")
    ? parsed.origin
    : null;
};

/**
 * True when an exception or a console error counts for the website. `origins` holds the origin of
 * each script of its stack (`originOf`). The state after a Back can still hold the errors of the
 * other page, so the scripts decide, not the page. Only an error with scripts of other origins alone
 * does not count. An error without a known origin counts on each page.
 */
export const isSiteError = (
  origins: ReadonlyArray<string | null>,
  siteOrigin: string | null,
): boolean => {
  const known = origins.filter((origin) => origin !== null);
  return siteOrigin === null || known.length === 0 || known.includes(siteOrigin);
};
