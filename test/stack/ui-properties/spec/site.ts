/**
 * Separates the pages of the website from the pages of other sites. A click can open a page of
 * another site, for example when the layout moves and an external link gets the click. Bombadil then
 * goes back, but it first checks the properties in that state. This module imports nothing,
 * because the extractors of the specification run it in the page.
 */

/** The host of the local stack. `startsOnSite` of the specification fails for another host. */
const SITE_HOST = "localhost";

/**
 * True for an `http` or `https` URL of another host than the local stack. Another URL, such as
 * `about:blank`, is not a page of another site, so the properties check it.
 */
export const isElsewhere = (url: string): boolean => {
  const parsed = URL.parse(url);
  return (
    parsed !== null &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.hostname !== SITE_HOST
  );
};

/** The part of a stack frame that names its script. */
interface Frame {
  readonly url: string;
}

/**
 * True for an exception or a console error that belongs to the website. The state after a Back from
 * another site can still hold the errors of that site, so the script of the error decides, not the
 * page. The Content-Security-Policy of the website lets no script of another host run on its pages.
 * An error without a script belongs to the page of the state.
 */
export const isSiteError = (
  stack: ReadonlyArray<Frame> | null,
  scriptUrl: string | null,
  pageUrl: string,
): boolean => {
  const source = [stack?.[0]?.url, scriptUrl].find(
    (url) => url !== undefined && url !== null && url !== "",
  );
  return !isElsewhere(source ?? pageUrl);
};
