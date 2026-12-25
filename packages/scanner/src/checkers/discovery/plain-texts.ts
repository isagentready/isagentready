/**
 * The texts of 1.1 and 1.3 under `evidenceTexts: "plain"`. Each text names
 * the cause in words that a site owner can act on. The Elixir rules keep the
 * internal term of the cause in the text.
 */
import type { PageFetchFailure } from "../../fetch-errors.ts";
import type { SitemapReason } from "../../response-authenticity.ts";

export interface PlainText {
  readonly details: string;
  readonly recommendation: string;
}

/** 1.1: the scanner did not receive robots.txt. `%{limit}` is the body limit. */
export const robotsFailureTexts: Readonly<Record<PageFetchFailure, PlainText>> = {
  body_too_large: {
    details: "robots.txt is larger than the scanner limit of %{limit} bytes, so it was not read.",
    recommendation:
      "Make robots.txt smaller than 500 KiB. RFC 9309 lets a crawler ignore the rest of a larger file.",
  },
  redirect_downgrade: {
    details:
      "robots.txt redirects from HTTPS to HTTP. The scanner does not follow a redirect to an insecure URL.",
    recommendation: "Serve /robots.txt over HTTPS without a redirect to HTTP.",
  },
  redirect_limit: {
    details: "robots.txt redirects in a loop or too many times, so it was not read.",
    recommendation: "Serve /robots.txt directly, without a redirect loop.",
  },
  tls_error: {
    details: "The TLS connection for robots.txt failed, so it was not read.",
    recommendation:
      "Check the TLS certificate (valid, not expired, complete chain) of the host that serves /robots.txt.",
  },
  connection_closed: {
    details: "The server closed the connection before the scanner received robots.txt.",
    recommendation:
      "Check that the server, CDN or firewall does not close connections from automated clients for /robots.txt.",
  },
  unreadable_response: {
    details:
      "The scanner cannot read the response for robots.txt: an invalid Content-Length, an unsupported content encoding, or a compressed body that does not decode.",
    recommendation:
      "Serve /robots.txt with a valid Content-Length and without a content encoding. The scanner asks for a body without compression (Accept-Encoding: identity).",
  },
  other: {
    details: "The scanner did not receive a usable response for robots.txt.",
    recommendation:
      "Check that /robots.txt answers from the public internet and that a redirect has a valid Location, then scan again.",
  },
};

/** 1.3 with more than one reason: only the checks of the entries can fail together. */
export const sitemapEntryTexts: PlainText = {
  details:
    "The sitemap at %{url} has more than one problem with its entries: entries without a valid full URL on this origin, invalid lastmod values, or pages without a complete HTTP 2xx response.",
  recommendation:
    "Keep sitemap URLs same-origin, use valid lastmod values, and ensure sampled pages return successful responses.",
};

/** 1.3 for a sitemap that the scanner did not read, although it can be valid. */
export const unreadSitemapTexts = {
  too_large:
    "The sitemap at %{url}, or each sitemap that the scanner read from it, is larger than 2,000,000 bytes. The scanner does not read a larger file, so this is not measured. The sitemap protocol allows 50 MB.",
  other_origin:
    "robots.txt names a sitemap on another origin: %{url}. The scanner reads only sitemaps on the scanned origin, so this is not measured.",
} as const;

/** 1.3: one text per reason. Every text can use `%{url}`, the URL of the sitemap. */
export const sitemapReasonTexts: Readonly<Record<SitemapReason, PlainText>> = {
  unsafe_xml_declaration: {
    details:
      "The response at %{url} is an HTML page, or it contains a DOCTYPE or ENTITY declaration (also in a comment), so it does not count as a sitemap.",
    recommendation:
      "Serve sitemap XML without a DOCTYPE at the sitemap URL. When no sitemap exists at this URL, answer with HTTP 404.",
  },
  sitemap_entry_limit_exceeded: {
    details:
      "The response at %{url} has more than 50,000 url or sitemap elements, comments included. That is the limit of the sitemap protocol.",
    recommendation:
      "Divide the sitemap into files of at most 50,000 URLs, and list the files in a sitemap index.",
  },
  sitemap_too_large: {
    details: unreadSitemapTexts.too_large,
    recommendation: "Use a sitemap index with smaller sitemaps.",
  },
  invalid_xml: {
    details: "The scanner cannot read the response at %{url} as XML.",
    recommendation:
      "Check the file with an XML validator. For a .gz file, check that it is a complete gzip file with XML in it.",
  },
  empty_sitemap: {
    details: "The sitemap or sitemap index at %{url} has no entries with a URL.",
    recommendation: "Add page URLs to a sitemap, or sitemap URLs to a sitemap index.",
  },
  invalid_sitemap_root: {
    details: "The XML at %{url} is not a sitemap: its root element is not urlset or sitemapindex.",
    recommendation: "Use urlset or sitemapindex as the root element of the sitemap.",
  },
  cross_origin_url: {
    details:
      "The sitemap at %{url} redirects to another origin, or it has an entry without a valid full URL on this origin.",
    recommendation:
      "List valid full URLs with the same scheme, host and port as the sitemap, for example the www host in both.",
  },
  invalid_lastmod: {
    details: "The sitemap at %{url} has a lastmod value that is not a valid date.",
    recommendation: "Use a W3C date for each lastmod, for example 2027-01-15.",
  },
  unreachable_url: {
    details:
      "The scanner requested up to three pages from the sitemap at %{url}. At least one did not give a complete HTTP 2xx response on this origin.",
    recommendation:
      "Check that the pages in the sitemap answer automated clients with HTTP 2xx. Remove a URL only when the page does not exist or redirects to another origin.",
  },
  invalid_child_sitemap: {
    details:
      "The scanner reads up to two sitemaps of this origin from the index at %{url}. At least one is not reachable or fails a sitemap check.",
    recommendation:
      "Check the first two sitemaps of this origin in the index: at most 50,000 entries, valid XML, URLs on this origin, valid lastmod values, and pages that answer with HTTP 2xx.",
  },
  sitemap_depth_exceeded: {
    details: "The sitemap index at %{url} lists another sitemap index.",
    recommendation: "List only sitemaps, not another sitemap index, in the sitemap index.",
  },
  request_failed: {
    details: "The scanner did not receive a usable response for the sitemap at %{url}.",
    recommendation: "Check that the sitemap answers from the public internet, then scan again.",
  },
};
