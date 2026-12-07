/**
 * Search engine indexing per stage. Only the production stage allows it. Each other stage (a
 * preview stage on a `workers.dev` host, local development, the stack lane) sends
 * `X-Robots-Tag: noindex, nofollow` on each response and serves a robots.txt that disallows
 * every path. The stage comes from `ISAGENTREADY_ENV` (`.env.schema`). The API Worker reads it in
 * `ApiRuntime.ts` (`http/frame/indexed.ts`). `apps/web/src/Website.ts` gives it to the web Worker as
 * a binding and to the asset layer as its settings.
 */

export type SearchIndexing = "allow" | "block";

/** `allow` for the production stage only. An unknown or missing stage blocks indexing. */
export const searchIndexing = (stage: unknown): SearchIndexing =>
  stage === "production" ? "allow" : "block";

const ROBOTS_TAG = "noindex, nofollow";

/** The header of each Worker response on a stage that blocks indexing. */
export const indexingHeaders = (
  indexing: SearchIndexing,
): ReadonlyArray<readonly [string, string]> =>
  indexing === "allow" ? [] : [["x-robots-tag", ROBOTS_TAG]];

/** The robots.txt of a stage that blocks indexing. */
export const blockedRobotsTxt = "User-agent: *\nDisallow: /\n";

/** The asset layer settings of a stage that blocks indexing. */
export type IndexingAssets = {
  /** The `_headers` rules: the header on each static file. */
  readonly headers: string;
  /** The Worker answers `/robots.txt` before the static file. */
  readonly runWorkerFirst: Array<string>;
};

/**
 * The asset layer settings of a stage. Production keeps the default: the asset layer serves
 * `public/robots.txt` and each static file without the header.
 */
export const indexingAssets = (indexing: SearchIndexing): IndexingAssets | undefined =>
  indexing === "allow"
    ? undefined
    : { headers: `/*\n  X-Robots-Tag: ${ROBOTS_TAG}\n`, runWorkerFirst: ["/robots.txt"] };
