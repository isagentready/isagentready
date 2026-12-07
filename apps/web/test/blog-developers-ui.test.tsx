// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { ReadingProgress } from "../src/blog/reading-progress.tsx";
import { BlogIndexView } from "../src/routes/$locale/blog/index.tsx";
import { isNotFound } from "@tanstack/react-router";
import { BlogPostView, Route as BlogPostRoute } from "../src/routes/$locale/blog/$slug.tsx";
import { DevelopersView } from "../src/routes/$locale/developers.tsx";
import { defaultShellConfig, type PageContext } from "../src/shell/context.ts";

const context: PageContext = { locale: "en", shell: defaultShellConfig };

describe("blog index UX", () => {
  it("renders accessible tag filter nav with sufficient contrast, counts and aria-current", () => {
    const html = renderToStaticMarkup(
      <BlogIndexView context={context} tag="seo" page={undefined} />,
    );
    expect(html).toContain("<nav");
    expect(html).toContain('aria-current="true"');
    expect(html).not.toContain("text-base-content/50");
    expect(html).not.toContain("opacity-75");
    expect(html).toContain("text-base-content/70");
    expect(html).toContain("focus-visible:outline-2");
    expect(html).toContain("tabular-nums");
    expect(html).toContain(">AI agents<");
    expect(html).toContain(">Getting started<");
    expect(html).not.toContain(">ai-agents<");
    expect(html).not.toContain(">getting-started<");
    expect(html).toContain('href="/en/blog?tag=ai-agents"');
  });

  it("renders Dutch readable tag labels on Dutch blog pages", () => {
    const nlContext: PageContext = { locale: "nl", shell: defaultShellConfig };
    const html = renderToStaticMarkup(
      <BlogIndexView context={nlContext} tag={undefined} page={undefined} />,
    );
    expect(html).toContain(">AI-agents<");
    expect(html).toContain(">Aan de slag<");
    expect(html).toContain(">Agentprotocollen<");
    expect(html).toContain(">Webstandaarden<");
    expect(html).toContain(">Toegankelijkheid<");
    expect(html).toContain('href="/nl/blog?tag=getting-started"');
  });

  it("shows a reset link in the empty state when a tag has no matching posts", () => {
    const html = renderToStaticMarkup(
      <BlogIndexView context={context} tag="nonexistent-tag" page={undefined} />,
    );
    expect(html).toContain('href="/en/blog"');
    expect(html).toContain("Show all articles");
  });
});

describe("blog post UX", () => {
  it("clears the floating breadcrumb, fixes CTA heading level, and provides 44px author and copy actions", () => {
    const html = renderToStaticMarkup(
      <BlogPostView
        context={context}
        post={{
          slug: "test-post",
          title: "Test Post",
          description: "Summary",
          publishedAt: "2026-04-01",
          updatedAt: undefined,
          readingTime: 5,
          tags: ["ai-agents", "getting-started"],
          author: "Bart Waardenburg",
          order: 1,
          locale: "en",
        }}
        related={[]}
      />,
    );
    expect(html).toContain("pt-20 pb-8 sm:pt-24 sm:pb-12");
    expect(html).toContain("size-11");
    expect(html).toContain("data-copy-text");
    expect(html).toContain("https://isagentready.com/en/blog/test-post");
    expect(html).toContain('id="blog-reading-progress"');
    expect(html).toMatch(/<h2[^>]*>Scan your website/);
    expect(html).toContain(">AI agents<");
    expect(html).toContain(">Getting started<");
    expect(html).toContain("normal-case");
  });

  it("hides reading progress when reduced motion is preferred", () => {
    const html = renderToStaticMarkup(<ReadingProgress targetId="blog-article" />);
    expect(html).toContain("motion-reduce:hidden");
  });

  it("answers 404 with a not-found title for an unknown blog slug", async () => {
    const loader = BlogPostRoute.options.loader;
    expect(typeof loader).toBe("function");
    if (typeof loader !== "function") return;
    const result: unknown = await Reflect.apply(loader, undefined, [
      { params: { locale: "en", slug: "no-such-post" }, context },
    ]);
    expect(isNotFound(result)).toBe(true);
    const headFn = BlogPostRoute.options.head;
    expect(typeof headFn).toBe("function");
    if (typeof headFn !== "function") return;
    const head: unknown = Reflect.apply(headFn, undefined, [
      { match: { context, pathname: "/en/blog/no-such-post" }, loaderData: undefined },
    ]);
    expect(typeof head === "object" && head !== null && "meta" in head).toBe(true);
    if (typeof head !== "object" || head === null || !("meta" in head)) return;
    expect(head.meta).toContainEqual({
      title: expect.stringContaining("Page not found"),
    });
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
  });
});

describe("developers hub UX", () => {
  it("renders section jump navigation, machine-readable endpoints and a reference heading", () => {
    const html = renderToStaticMarkup(<DevelopersView context={context} />);
    expect(html).toContain('id="developer-jump-nav"');
    expect(html).toContain('href="#developer-cli"');
    expect(html).toContain('href="#developer-sdk"');
    expect(html).toContain('href="#developer-reference"');
    expect(html).toContain('href="#developer-ci"');
    expect(html).toContain('href="/openapi.json"');
    expect(html).toContain('href="/api/v2/checkpoints"');
    expect(html).toContain('href="/.well-known/mcp/server-card.json"');
    expect(html).toContain('id="developer-reference"');
  });
});
