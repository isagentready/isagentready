/**
 * The asset layer rules of the web Worker. The stack lane checks the headers of a served file
 * (`test/stack/pages.test.ts`).
 */
import { describe, expect, it } from "vite-plus/test";
import { HASHED_ASSET_HEADERS, websiteAssets } from "../src/shell/asset-headers.ts";

const IMMUTABLE = "Cache-Control: public, max-age=31536000, immutable";

describe("websiteAssets", () => {
  it("keeps the hashed build files for a year on the production stage", () => {
    const assets = websiteAssets("allow");
    expect(assets).toEqual({ headers: HASHED_ASSET_HEADERS });
    expect(assets.headers).toBe(`/assets/*\n  ${IMMUTABLE}\n`);
  });

  it("keeps the cache rule next to the indexing rules on another stage", () => {
    expect(websiteAssets("block")).toEqual({
      headers: `/assets/*\n  ${IMMUTABLE}\n/*\n  X-Robots-Tag: noindex, nofollow\n`,
      runWorkerFirst: ["/robots.txt"],
    });
  });

  it("gives the cache rule only to the paths below /assets/", () => {
    const rulePaths = websiteAssets("block")
      .headers.split("\n")
      .filter((line) => line.startsWith("/"));
    expect(rulePaths).toEqual(["/assets/*", "/*"]);
  });
});
