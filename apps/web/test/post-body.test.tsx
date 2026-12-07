import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { PostBody, preloadPostBody } from "../src/blog/post-body.tsx";

const slug = "what-is-webmcp-and-why-your-website-needs-it";

describe("PostBody", () => {
  it("renders the whole article in the first HTML after the loader loaded the chunk", async () => {
    expect(await preloadPostBody("en", slug)).toBe(true);
    const html = renderToString(<PostBody locale="en" slug={slug} checkpointCount={77} />);
    expect(html).toContain("WebMCP (Web Model Context Protocol) is a browser API");
    expect(html).toContain('<h2 id="what-is-webmcp"');
    expect(html).not.toContain("<template");
  });

  it("renders the count of the methodology in place of the checkpoint count", async () => {
    await preloadPostBody("en", "build-for-agents-why-clis-are-the-new-distribution-channel");
    const html = renderToString(
      <PostBody
        locale="en"
        slug="build-for-agents-why-clis-are-the-new-distribution-channel"
        checkpointCount={9876}
      />,
    );
    expect(html).toContain("9876");
  });

  it("reports an unknown post", async () => {
    expect(await preloadPostBody("en", "no-such-post")).toBe(false);
    expect(renderToString(<PostBody locale="en" slug="no-such-post" checkpointCount={1} />)).toBe(
      "",
    );
  });

  it("renders inline prose links without inline-flex or trailing space before punctuation", async () => {
    const nlSlug = "content-negotiation-for-ai-agents-why-sentry-serves-markdown-over-html";
    expect(await preloadPostBody("nl", nlSlug)).toBe(true);
    const html = renderToString(<PostBody locale="nl" slug={nlSlug} checkpointCount={74} />);
    const linkMatch =
      /<a\b[^>]*href="https:\/\/cra\.mr\/optimizing-content-for-agents\/"[^>]*>.*?<\/a>\./.exec(
        html,
      );
    expect(linkMatch).not.toBeNull();
    const linkHtml = linkMatch?.[0] ?? "";
    expect(linkHtml).not.toContain("inline-flex");
    expect(linkHtml).toContain("voor AI agents</a>.");
  });

  it("makes scrollable blog tables keyboard-focusable and gives every th text", async () => {
    const tableSlug = "ai-crawlers-ignore-llms-txt-but-ai-agents-dont";
    for (const locale of ["en", "nl"] as const) {
      expect(await preloadPostBody(locale, tableSlug)).toBe(true);
      const html = renderToString(
        <PostBody locale={locale} slug={tableSlug} checkpointCount={74} />,
      );
      expect(html).toMatch(/<div[^>]*overflow-x-auto[^>]*tabindex="0"[^>]*>/);
      expect(html).not.toMatch(/<th\b[^>]*>\s*<\/th>/);
    }
  });

  it("renders what-is-ai-agent-readiness with the four 2027-01 categories in both locales", async () => {
    const readinessSlug = "what-is-ai-agent-readiness";
    for (const [locale, headingId, category, forbidden] of [
      [
        "en",
        "the-four-categories-of-ai-agent-readiness",
        "Access and discovery",
        "five categories",
      ],
      [
        "nl",
        "the-four-categories-of-ai-agent-readiness",
        "Toegang en vindbaarheid",
        "vijf categorieën",
      ],
    ] as const) {
      expect(await preloadPostBody(locale, readinessSlug)).toBe(true);
      const html = renderToString(
        <PostBody locale={locale} slug={readinessSlug} checkpointCount={65} />,
      );
      expect(html).toContain(`id="${headingId}"`);
      expect(html).toContain(category);
      expect(html).not.toContain(forbidden);
    }
  });

  it("links the CLI blog post to the isagentready organisation repository in both locales", async () => {
    const cliSlug = "build-for-agents-why-clis-are-the-new-distribution-channel";
    for (const locale of ["en", "nl"] as const) {
      expect(await preloadPostBody(locale, cliSlug)).toBe(true);
      const html = renderToString(<PostBody locale={locale} slug={cliSlug} checkpointCount={65} />);
      expect(html).toContain('href="https://github.com/isagentready/isagentready-cli"');
      expect(html).not.toContain("bartwaardenburg/isagentready-cli");
    }
  });
});
