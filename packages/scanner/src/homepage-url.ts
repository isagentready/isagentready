/**
 * The URL whose origin robots.txt and the site probes use. The checkers that
 * read robots.txt share it, so that one report describes one origin.
 */
import type { CheckerRules } from "./checker-rules.ts";
import { interstitialHost } from "./interstitial.ts";

/**
 * With the rule `homepage`, it is the final URL. When a page of another site
 * stands before the site, it is the requested URL.
 */
export const homepageUrl = (
  origin: CheckerRules["discoveryOrigin"],
  requestedUrl: string,
  finalUrl: string,
): string => {
  switch (origin) {
    case "requested":
      return requestedUrl;
    case "homepage":
      return interstitialHost(requestedUrl, finalUrl) === undefined ? finalUrl : requestedUrl;
    default: {
      const exhaustive: never = origin;
      return exhaustive;
    }
  }
};
