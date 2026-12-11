import {
  parseSearchWith,
  stringifySearchWith,
  type SearchParser,
  type SearchSerializer,
} from "@tanstack/react-router";

/**
 * The URL options of the router: the path and query rules of Phoenix. `router.tsx` uses them,
 * and `test/canonical-path.test.ts` checks that a request URL is its own canonical URL.
 */
export const routerUrlOptions: {
  readonly trailingSlash: "preserve";
  readonly parseSearch: SearchParser;
  readonly stringifySearch: SearchSerializer;
} = {
  // Phoenix serves `/en` and `/en/` without a redirect. The router keeps the path as it is.
  trailingSlash: "preserve",
  // A query value is a plain string, as in Phoenix. The default JSON encoding would turn
  // `?page=1` into `?page=%221%22` and redirect to it.
  parseSearch: parseSearchWith((value) => value),
  stringifySearch: stringifySearchWith((value) => String(value)),
};
