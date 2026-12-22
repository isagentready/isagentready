/**
 * Port of `Isagentready.PublicScanRoutes.normalize_domain/1`: the canonical public domain of a
 * scan. The browser loads a module that imports this one, so this module must not import
 * `effect/Schema`. `routes.ts` gives the same rule with a typed error.
 */
import { trim } from "@isagentready/scanner/elixir";
import { canonicalSiteDomain } from "@isagentready/scanner/site-domain";
import { parseUri } from "@isagentready/scanner/uri";

const schemePattern = /^https?:\/\//i;

/**
 * The host in lower case without leading `www.` labels, or `undefined` when the domain has no
 * host. A value without a scheme gets `https://`.
 */
export const publicDomainOf = (domain: string): string | undefined => {
  const url = schemePattern.test(domain) ? trim(domain) : `https://${trim(domain)}`;
  const host = parseUri(url).host;
  if (typeof host !== "string" || host === "") {
    return undefined;
  }
  const normalized = canonicalSiteDomain(host);
  return normalized === "" ? undefined : normalized;
};
