/** The website address that a person types. The tool of the server still decides. */

interface Address {
  /** The bare host name, for `get_scan_results`. */
  readonly domain: string;
  /** The origin with its scheme, for `scan_website`. */
  readonly url: string;
}

/** The address of a text such as `example.com` or a complete URL, or `null` when it names no public host. */
export const addressOf = (input: string): Address | null => {
  const text = input.trim();
  const href = /^[a-z][a-z\d+.-]*:\/\//iu.test(text) ? text : `https://${text}`;
  if (text === "" || !URL.canParse(href)) {
    return null;
  }
  const { protocol, hostname, origin } = new URL(href);
  const isWeb = protocol === "https:" || protocol === "http:";
  return isWeb && /^[^.].*\.[^.]+$/u.test(hostname) ? { domain: hostname, url: origin } : null;
};
