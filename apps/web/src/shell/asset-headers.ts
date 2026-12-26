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

/** Non-hashed static images, icons, and web manifest cached at the edge and browser for one day. */
const STATIC_ASSET_CACHE = "Cache-Control: public, max-age=86400, stale-while-revalidate=604800";

const STATIC_ASSET_PATHS = [
  "/images/*",
  "/favicon.ico",
  "/favicon.svg",
  "/favicon-16x16.png",
  "/favicon-32x32.png",
  "/favicon-96x96.png",
  "/apple-touch-icon.png",
  "/android-chrome-192x192.png",
  "/android-chrome-512x512.png",
  "/site.webmanifest",
] as const;

export const STATIC_ASSET_HEADERS = STATIC_ASSET_PATHS.map(
  (path) => `${path}\n  ${STATIC_ASSET_CACHE}\n`,
).join("");

const BASE_ASSET_HEADERS = HASHED_ASSET_HEADERS + STATIC_ASSET_HEADERS;

/** The asset layer settings of the web Worker. */
type WebsiteAssets = {
  /** The raw `_headers` rules. */
  readonly headers: string;
  /** The paths that the Worker answers before the static file. */
  readonly runWorkerFirst?: Array<string>;
};

/** The asset layer settings of a stage: the cache rules, plus the indexing rules of the stage. */
export const websiteAssets = (indexing: SearchIndexing): WebsiteAssets => {
  const blocked = indexingAssets(indexing);
  return blocked === undefined
    ? { headers: BASE_ASSET_HEADERS }
    : { headers: BASE_ASSET_HEADERS + blocked.headers, runWorkerFirst: blocked.runWorkerFirst };
};
