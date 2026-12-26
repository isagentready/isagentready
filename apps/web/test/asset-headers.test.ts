/**
 * The asset layer rules of the web Worker. The stack lane checks the headers of a served file
 * (`test/stack/pages.test.ts`).
 */
import { describe, expect, it } from "vite-plus/test";
import {
  HASHED_ASSET_HEADERS,
  STATIC_ASSET_HEADERS,
  websiteAssets,
} from "../src/shell/asset-headers.ts";

const IMMUTABLE = "Cache-Control: public, max-age=31536000, immutable";
const STATIC_CACHE = "Cache-Control: public, max-age=86400, stale-while-revalidate=604800";

describe("websiteAssets", () => {
  it("keeps hashed build files immutable and caches static images and icons on production", () => {
    const assets = websiteAssets("allow");
    expect(assets).toEqual({ headers: HASHED_ASSET_HEADERS + STATIC_ASSET_HEADERS });
    expect(assets.headers).toContain(`/assets/*\n  ${IMMUTABLE}\n`);
    expect(assets.headers).toContain(`/images/*\n  ${STATIC_CACHE}\n`);
    expect(assets.headers).toContain(`/favicon.ico\n  ${STATIC_CACHE}\n`);
    expect(assets.headers).toContain(`/site.webmanifest\n  ${STATIC_CACHE}\n`);
  });

  it("keeps the cache rules next to the indexing rules on another stage", () => {
    expect(websiteAssets("block")).toEqual({
      headers: `${HASHED_ASSET_HEADERS}${STATIC_ASSET_HEADERS}/*\n  X-Robots-Tag: noindex, nofollow\n`,
      runWorkerFirst: ["/robots.txt"],
    });
  });

  it("gives the immutable cache rule only to /assets/*", () => {
    const immutableRules = websiteAssets("block")
      .headers.split("\n")
      .filter((line) => line.includes("immutable"));
    expect(immutableRules).toEqual([`  ${IMMUTABLE}`]);
  });
});
