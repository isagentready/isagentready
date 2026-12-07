/**
 * `detect_auth_signals/4`: the page offers authentication. A
 * `WWW-Authenticate` header, a password input, or a same-site control whose
 * label or target path names a sign-in flow counts. Prose and scripts that
 * only describe login do not count.
 */
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import { downcase, trim } from "../../elixir.ts";
import type { Headers } from "../../fetcher.ts";
import type { HtmlElement } from "../../html/parser.ts";
import { attribute, find, getAttribute, text } from "../../html/query.ts";
import type { HtmlDocument } from "../../html-analyzer.ts";
import { sameSite } from "../../origin.ts";
import { asciiSpace, endAnchor } from "../../regex.ts";
import { type Uri, mergeUri, newUri, uriToString } from "../../uri.ts";

// `\A\s*(?:log[ -]?in|...)(?:\s*\z|\s+(?:with|using|via|to)\b)` with the `i` flag.
// Anchored at the start; each whitespace run is scanned at most twice: linear.
const authLabelPattern = new RegExp(
  `^${asciiSpace}*(?:log[ -]?in|sign[ -]?in|sign[ -]?up|register|create (?:an? )?account)(?:${asciiSpace}*$|${asciiSpace}+(?:with|using|via|to)\\b)`,
  "i",
);

// Anchored, with bounded alternatives. PCRE `$` also matches before a final newline.
const authPathPattern = new RegExp(
  `^/(?:[a-z]{2}(?:-[a-z]{2})?/)?(?:(?:accounts?|users?)/)?(?:log[-_]?in|sign[-_]?in|sign[-_]?up|register|auth|oauth|authorize|sessions?)(?:/|${endAnchor})`,
  "i",
);

/** `auth_label?/1`: the text, `value`, `aria-label` or `alt` of the element is a sign-in label. */
const hasAuthLabel = (element: HtmlElement): boolean =>
  Arr.some(
    [
      text(element),
      ...attribute(element, "value"),
      ...attribute(element, "aria-label"),
      ...attribute(element, "alt"),
    ],
    (value) => authLabelPattern.test(value),
  );

/**
 * The page URL, parsed once with `URI.new/1`. A page has many links, and
 * the page URL can be long, so a parse per element would cost links times
 * URL length.
 */
type PageBase = Uri | undefined;

/** The single `name` attribute of the element, resolved on the page URL. */
const resolvedTarget = (element: HtmlElement, name: string, base: Uri): Uri | undefined => {
  const values = attribute(element, name);
  const target = newUri(trim(values[0] ?? ""));
  return values.length === 1 && target.ok ? mergeUri(base, target.uri) : undefined;
};

/**
 * A same-site HTTP(S) URL without user information. `Origin.same_site?/2`
 * parses the page URL with `URI.new/1`, so the parsed base gives the same site.
 */
const isSameSiteHttp = (uri: Uri, base: Uri): boolean => {
  if (uri.userinfo !== undefined || (uri.scheme !== "http" && uri.scheme !== "https")) {
    return false;
  }
  const resolved = uriToString(uri);
  return resolved !== undefined && sameSite(base, resolved);
};

/** `auth_navigation?/3`: a same-site HTTP(S) target with a sign-in label or a sign-in path. */
const isAuthNavigation = (element: HtmlElement, name: string, base: PageBase): boolean => {
  const uri = base === undefined ? undefined : resolvedTarget(element, name, base);
  return (
    uri !== undefined &&
    base !== undefined &&
    isSameSiteHttp(uri, base) &&
    (hasAuthLabel(element) || authPathPattern.test(uri.path ?? ""))
  );
};

const authInputTypes = new Set(["submit", "button", "image"]);

/** `auth_control?/2`. */
const isAuthControl = (element: HtmlElement, base: PageBase): boolean => {
  switch (element.tag) {
    case "input": {
      const type = downcase(getAttribute(element, "type") ?? "");
      return type === "password" || (authInputTypes.has(type) && hasAuthLabel(element));
    }
    case "button":
      return hasAuthLabel(element);
    case "a":
      return isAuthNavigation(element, "href", base);
    case "form":
      return isAuthNavigation(element, "action", base);
    default:
      return false;
  }
};

/** `detect_auth_signals/4`. `pageUrl` is the final URL of the page. */
export const detectAuthSignals = (
  headers: Headers,
  doc: HtmlDocument,
  pageUrl: string,
): boolean => {
  if (Rec.has(headers, "www-authenticate")) {
    return true;
  }
  const parsed = newUri(pageUrl);
  const base: PageBase = parsed.ok ? parsed.uri : undefined;
  return Arr.some(find(doc, "input, button, a[href], form[action]"), (element) =>
    isAuthControl(element, base),
  );
};
