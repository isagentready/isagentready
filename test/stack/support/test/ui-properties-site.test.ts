/**
 * The Bombadil specification checks only the pages and the errors of the website
 * (`ui-properties/spec/site.ts`). These tests cover the decisions; `pnpm test:ui-properties` runs
 * the specification.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { isSiteError, originOf } from "../../ui-properties/spec/site.ts";

const site = "http://localhost:1338";
const script = `${site}/assets/app.js`;
const other = "https://docs.example.com/app.js";

describe("the pages of the Bombadil specification", () => {
  it.each([
    { url: `${site}/en/blog?tag=mcp#top`, origin: site },
    { url: "http://localhost:1337/health", origin: "http://localhost:1337" },
    { url: "https://localhost:1338/", origin: "https://localhost:1338" },
    { url: "about:blank", origin: null },
    { url: "chrome-error://chromewebdata/", origin: null },
    { url: "", origin: null },
  ])("takes the origin of $url", ({ url, origin }) => {
    expect(originOf(url)).toBe(origin);
  });

  it.each([
    { name: "a script of the website", scripts: [script], counts: true },
    { name: "a script of another origin", scripts: [other], counts: false },
    {
      name: "another port of the same host",
      scripts: ["http://localhost:1337/a.js"],
      counts: false,
    },
    { name: "a frame without a URL before the website", scripts: ["", script], counts: true },
    {
      name: "a script of another origin that the website calls",
      scripts: [other, script],
      counts: true,
    },
    { name: "a frame without a URL before another origin", scripts: ["", other], counts: false },
    { name: "no script", scripts: [], counts: true },
    { name: "only a frame without a URL", scripts: [""], counts: true },
  ])("counts an error for the website ($counts): $name", ({ scripts, counts }) => {
    expect(isSiteError(Arr.map(scripts, originOf), site)).toBe(counts);
  });

  it("counts each error while the origin of the website is not known", () => {
    expect(isSiteError([originOf(other)], null)).toBe(true);
  });
});
