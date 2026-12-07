import { describe, expect, it } from "vite-plus/test";
import { pageHref } from "./pagination.tsx";

describe("pageHref", () => {
  it("adds the page as the query of a plain base URL", () => {
    expect(pageHref("/en/blog", 2)).toBe("/en/blog?page=2");
  });

  it("keeps the query of a base URL and adds the page", () => {
    expect(pageHref("/en/blog?tag=seo", 3)).toBe("/en/blog?tag=seo&page=3");
  });

  it("links to the query of the current page without a base URL", () => {
    expect(pageHref(undefined, 2)).toBe("?page=2");
  });
});
