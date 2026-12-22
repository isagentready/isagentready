/** The website address that a person types. The tool of the server still decides. */

interface Address {
  /** The bare host name, for `get_scan_results`. */
  readonly domain: string;
  /** The origin with its scheme, for `scan_website`. */
  readonly url: string;
}

/** The address of a text such as `example.com` or a complete URL, or `null` when it names no public host. */
export const addressOf = (input: string): Address | null => {
  // The parser of a URL drops these characters too. The check of the user information must not see them.
  const text = input.trim().replace(/[\t\n\r]/gu, "");
  const href = /^[a-z][a-z\d+.-]*:\/\//iu.test(text) ? text : `https://${text}`;
  if (text === "" || !URL.canParse(href)) {
    return null;
  }
  const { protocol, hostname, origin, username, password } = new URL(href);
  const isWeb = protocol === "https:" || protocol === "http:";
  // The scanner refuses user information, also when it is empty. The view sends no password to a host.
  // The parser skips extra slashes, and gives empty user information as no user information.
  const hasUser = `${username}${password}` !== "" || /^[^:]*:[/\\]*[^/?#\\]*@/u.test(href);
  return isWeb && !hasUser && /^[^.].*\.[^.]+$/u.test(hostname)
    ? { domain: hostname, url: origin }
    : null;
};

/** The host name in the form that the server compares: ASCII, without `www.`. */
const siteOf = (domain: string): string | undefined =>
  addressOf(domain)?.domain.replace(/^(?:www\.)+/u, "");

/** Whether two domains are the same site. The server answers for `www.example.com` with `example.com`. */
export const isSameSite = (left: string, right: string): boolean => {
  const site = siteOf(left);
  return site !== undefined && site === siteOf(right);
};
