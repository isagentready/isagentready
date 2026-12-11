/**
 * The site domain of a host in lower case: the host without each leading
 * `www.` label. Port of `String.replace_leading(host, "www.", "")` in
 * `Website.changeset/2` and `PublicScanRoutes.normalize_domain/1`.
 *
 * The scan API, the public result routes and the scan buttons of the tools
 * use `canonicalSiteDomain`, so that each names the same domain with the same
 * lower-case rule.
 */
import * as Str from "effect/String";
import { downcase } from "./elixir.ts";

const www = "www.";
const trailingDot = /[.。\uFF0E\uFF61]$/u;

/** Whether a host ends with an ASCII or IDNA trailing dot. */
export const hasTrailingDot = (host: string): boolean => trailingDot.test(host);

/** The host without each leading `www.` label (`String.replace_leading/3`). */
export const siteDomain = (host: string): string => {
  let rest = host;
  while (Str.startsWith(rest, www)) {
    rest = Str.slice(rest, www.length);
  }
  return rest;
};

/**
 * The site domain of a host in any case: `String.downcase/1`, without each
 * leading `www.` label, and without one trailing ASCII or IDNA dot.
 * `String.downcase/1` is the rule of the website rows of Phoenix. `toLowerCase`
 * differs for a final capital sigma.
 */
export const canonicalSiteDomain = (host: string): string =>
  Str.replace(trailingDot, "")(siteDomain(downcase(host)));
