// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { Footer } from "../src/layout/footer.tsx";

describe("Footer source code link", () => {
  it("links to the public repository in the company group", () => {
    const page = new DOMParser().parseFromString(
      renderToStaticMarkup(<Footer locale="en" year={2026} />),
      "text/html",
    );
    const links = [
      ...page.querySelectorAll<HTMLAnchorElement>('[data-footer-navigation="company"] a'),
    ].filter((link) => link.textContent?.trim() === "GitHub (AGPL-3.0)");
    expect(links).toHaveLength(1);
    const [link] = links;
    expect(link?.getAttribute("href")).toBe("https://github.com/isagentready/isagentready");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")?.split(" ")).toEqual(
      expect.arrayContaining(["noopener", "noreferrer"]),
    );
  });
});
