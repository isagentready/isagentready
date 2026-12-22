/**
 * The Bombadil specification checks only the pages and the errors of the website
 * (`ui-properties/spec/site.ts`). These tests cover the decision; `pnpm test:ui-properties` runs the
 * specification.
 */
import { describe, expect, it } from "@effect/vitest";
import { isElsewhere, isSiteError } from "../../ui-properties/spec/site.ts";

const site = "http://localhost:1338/en/blog";
const other = "https://docs.example.com/changelog";

describe("the pages of the Bombadil specification", () => {
  it.each([
    { url: site, elsewhere: false },
    { url: other, elsewhere: true },
    { url: "http://127.0.0.1:1338/en", elsewhere: true },
    { url: "https://localhost.example.com/", elsewhere: true },
    { url: "about:blank", elsewhere: false },
    { url: "chrome-error://chromewebdata/", elsewhere: false },
    { url: "", elsewhere: false },
  ])("takes $url as a page of another site: $elsewhere", ({ url, elsewhere }) => {
    expect(isElsewhere(url)).toBe(elsewhere);
  });

  it.each([
    {
      name: "a script of the website on its page",
      stack: site,
      script: null,
      page: site,
      own: true,
    },
    {
      name: "a script of the website after a click to another site",
      stack: site,
      script: null,
      page: other,
      own: true,
    },
    {
      name: "a script of another site after a Back",
      stack: other,
      script: null,
      page: site,
      own: false,
    },
    {
      name: "a script URL of another site without a stack",
      stack: null,
      script: other,
      page: site,
      own: false,
    },
    {
      name: "no script on a page of the website",
      stack: null,
      script: null,
      page: site,
      own: true,
    },
    {
      name: "an empty script URL on a page of the website",
      stack: "",
      script: "",
      page: site,
      own: true,
    },
    {
      name: "no script on a page of another site",
      stack: null,
      script: null,
      page: other,
      own: false,
    },
  ])("counts an error for the website ($own): $name", ({ stack, script, page, own }) => {
    expect(isSiteError(stack === null ? null : [{ url: stack }], script, page)).toBe(own);
  });
});
