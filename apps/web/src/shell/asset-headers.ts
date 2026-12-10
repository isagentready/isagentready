/**
 * The `_headers` rules of the asset layer of the web Worker (`Website.ts`).
 *
 * Vite writes each build file below `/assets/` with a content hash in its name, so the content of
 * such a URL never changes. Without a rule, the asset layer sends `public, max-age=0,
 * must-revalidate`, and the browser revalidates each file on each visit. The first matching rule
 * replaces that default.
 *
 * The `headers` prop of Alchemy replaces a `_headers` file in the build folder, so the rules of
 * each stage are in this module and not in `public/_headers`.
 */
import { indexingAssets, type SearchIndexing } from "@isagentready/api/indexing";

/** The rule for the hashed build files: the browser keeps them for a year and does not revalidate. */
export const HASHED_ASSET_HEADERS =
  "/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n";

/** The asset layer settings of the web Worker. */
type WebsiteAssets = {
  /** The raw `_headers` rules. */
  readonly headers: string;
  /** The paths that the Worker answers before the static file. */
  readonly runWorkerFirst?: Array<string>;
};

/** The asset layer settings of a stage: the cache rule, plus the indexing rules of the stage. */
export const websiteAssets = (indexing: SearchIndexing): WebsiteAssets => {
  const blocked = indexingAssets(indexing);
  return blocked === undefined
    ? { headers: HASHED_ASSET_HEADERS }
    : { headers: HASHED_ASSET_HEADERS + blocked.headers, runWorkerFirst: blocked.runWorkerFirst };
};
