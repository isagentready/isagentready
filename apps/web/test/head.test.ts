import { describe, expect, it } from "vite-plus/test";
import { defaultShellConfig, type PageContext } from "../src/shell/context.ts";
import { documentTitle, pageHead, pathWithoutLocale } from "../src/shell/head.ts";
import { htmlSafeJson } from "../src/shell/json.ts";
import { sites } from "../src/shell/site.ts";

const context = (locale: "en" | "nl"): PageContext => ({ shell: defaultShellConfig, locale });

const meta = (head: ReturnType<typeof pageHead>, key: string): unknown =>
  head.meta.find(
    (item) =>
      item !== undefined &&
      (Reflect.get(item, "name") === key || Reflect.get(item, "property") === key),
  )?.content;

describe("pageHead", () => {
  it("gives the defaults of the root layout without page data", () => {
    const head = pageHead({ context: context("en"), pathname: "/en/" });
    expect(head.meta[0]).toEqual({ title: "IsAgentReady · AI Agent Readiness Scanner" });
    expect(meta(head, "og:title")).toBe("IsAgentReady - AI Agent Readiness Scanner");
    expect(meta(head, "robots")).toBe("index, follow");
    expect(meta(head, "og:image")).toBe("https://isagentready.com/images/share-card.png");
    expect(JSON.stringify(head.scripts)).toContain("/android-chrome-512x512.png");
    expect(head.links[0]).toEqual({ rel: "canonical", href: "https://isagentready.com" });
  });

  it("builds the social title, the canonical URL and the hreflang links from the page", () => {
    const head = pageHead(
      { context: context("nl"), pathname: "/nl/blog/post" },
      {
        pageTitle: "Post",
        seo: { title: "Post", url: "https://isagentready.com/nl/blog/post", ogType: "article" },
      },
    );
    expect(head.meta[0]).toEqual({ title: "Post · AI Agent Readiness Scanner" });
    expect(meta(head, "og:title")).toBe("Post · IsAgentReady");
    expect(meta(head, "og:locale")).toBe("nl_NL");
    expect(meta(head, "author")).toBe("Bart Waardenburg");
    expect(head.links).toContainEqual({
      rel: "alternate",
      hrefLang: "en",
      href: "https://isagentready.com/en/blog/post",
    });
    expect(head.links).toContainEqual({
      rel: "alternate",
      type: "application/atom+xml",
      title: "IsAgentReady Blog",
      href: "/nl/feed.xml",
    });
  });

  it("uses the share image of WebMCP Audit on its own host", () => {
    const shell = { ...defaultShellConfig, siteKey: sites.webmcpaudit.key };
    const head = pageHead({ context: { shell, locale: "en" }, pathname: "/en/" });
    expect(meta(head, "og:image")).toBe(
      "https://webmcpaudit.com/images/share-card-webmcpaudit.png",
    );
  });

  it("appends the page nodes to the site graph", () => {
    const head = pageHead(
      { context: context("en"), pathname: "/en/about" },
      { seo: { jsonLd: [{ "@type": "FAQPage" }] } },
    );
    const children = head.scripts[0]?.children;
    const graph: unknown = JSON.parse(typeof children === "string" ? children : "null");
    expect(JSON.stringify(graph)).toContain('"@type":"FAQPage"');
    expect(JSON.stringify(graph)).toContain('"@id":"https://isagentready.com/#organization"');
  });

  it("returns the server error head when the route match status is error", () => {
    const head = pageHead(
      { context: context("en"), pathname: "/en/about", status: "error" },
      { pageTitle: "About", seo: { robots: "index, follow" } },
    );
    expect(head.meta[0]).toEqual({ title: "Server error · AI Agent Readiness Scanner" });
    expect(meta(head, "robots")).toBe("noindex, follow");
  });
});

describe("documentTitle", () => {
  it("drops the tagline when the page title is the tagline", () => {
    expect(documentTitle(sites.isagentready, "AI Agent Readiness Scanner")).toBe(
      "AI Agent Readiness Scanner",
    );
  });
});

describe("pathWithoutLocale", () => {
  it.each([
    ["/en", "/"],
    ["/en/", "/"],
    ["/nl/blog/", "/blog"],
    ["/en/scan/example.com", "/scan/example.com"],
  ])("%s gives %s", (pathname, path) => {
    expect(pathWithoutLocale(pathname, pathname.slice(1, 3))).toBe(path);
  });
});

describe("htmlSafeJson", () => {
  it("cannot close the script element", () => {
    const text = htmlSafeJson({ title: "</script><script>alert(1)</script>&" });
    expect(text).not.toContain("</script>");
    expect(text).not.toContain("<");
    expect(text).not.toContain("&");
    expect(JSON.parse(text)).toEqual({ title: "</script><script>alert(1)</script>&" });
  });
});
