// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { getPost } from "../src/blog/posts.ts";
import { ReadingProgress } from "../src/blog/reading-progress.tsx";
import { BlogIndexView } from "../src/routes/$locale/blog/index.tsx";
import { isNotFound } from "@tanstack/react-router";
import { BlogPostView, Route as BlogPostRoute } from "../src/routes/$locale/blog/$slug.tsx";
import { pageScanDocs } from "../src/pages/page-copy.ts";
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
    expect(html).toContain("text-muted");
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
  it("puts the breadcrumb above the title, fixes CTA heading level, and provides 44px author and copy actions", () => {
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
          usesItalic: false,
        }}
        related={[]}
      />,
    );
    expect(html).toMatch(
      /<header data-page-header=""[^>]*><nav aria-label="Breadcrumb"[\s\S]*<\/nav><h1/,
    );
    expect(html).toContain("size-11");
    expect(html).toContain("data-copy-text");
    expect(html).toContain("https://isagentready.com/en/blog/test-post");
    expect(html).toContain('id="blog-reading-progress"');
    expect(html).toMatch(/<h2[^>]*>Scan your website/);
    expect(html).toContain(">AI agents<");
    expect(html).toContain(">Getting started<");
    expect(html).not.toMatch(/uppercase[^>]*>AI agents</);
  });

  it("puts the icon of the article link on the icon itself, so a copy can hide it", () => {
    const post = getPost("en", "what-is-ai-agent-readiness");
    if (post === undefined) return expect.unreachable("the post is missing");
    const page = new DOMParser().parseFromString(
      renderToStaticMarkup(<BlogPostView context={context} post={post} related={[]} />),
      "text/html",
    );
    const button = page.querySelector('button[data-copy-snippet="blog-link"]');
    expect(button?.querySelector("[data-copy-icon]")?.className).toBe("ph-link");
    // An icon rule on the button has a higher specificity than the `hidden` class of the icon.
    expect(button?.className).not.toContain("ph-");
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

  /** The links of the head of the blog post page for a slug. */
  const postHeadLinks = async (slug: string): Promise<unknown> => {
    const loader = BlogPostRoute.options.loader;
    const headFn = BlogPostRoute.options.head;
    expect(typeof loader).toBe("function");
    expect(typeof headFn).toBe("function");
    if (typeof loader !== "function" || typeof headFn !== "function") return undefined;
    const loaderData: unknown = await Reflect.apply(loader, undefined, [
      { params: { locale: "en", slug }, context },
    ]);
    const head: unknown = Reflect.apply(headFn, undefined, [
      { match: { context, pathname: `/en/blog/${slug}` }, loaderData },
    ]);
    return typeof head === "object" && head !== null ? Reflect.get(head, "links") : undefined;
  };

  const italicPreload = expect.objectContaining({
    rel: "preload",
    as: "font",
    type: "font/woff2",
    crossOrigin: "anonymous",
    href: expect.stringMatching(/DMSans-Variable-Italic.*\.woff2/),
  });

  it("preloads the italic body font on a blog post with italic text", async () => {
    const links = await postHeadLinks("ai-crawlers-ignore-llms-txt-but-ai-agents-dont");
    expect(links).toContainEqual(italicPreload);
  });

  it("does not preload the italic body font on a blog post without italic text", async () => {
    const links = await postHeadLinks("what-ai-agents-actually-need-from-your-website");
    expect(Array.isArray(links)).toBe(true);
    expect(links).not.toContainEqual(italicPreload);
  });
});

describe("developers hub UX", () => {
  it("gives each copy snippet of the page its own usage id", () => {
    const html = renderToStaticMarkup(<DevelopersView context={context} />);
    const ids = [...html.matchAll(/data-copy-snippet="([^"]*)"/g)].map((match) => match[1]);
    const probes = ids.filter((id) => id?.startsWith("probe-"));
    expect(probes.length).toBeGreaterThan(1);
    expect(new Set(probes).size).toBe(probes.length);
  });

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

  it("names each setup request before the CI workflow, and the headers of a webhook", () => {
    const html = renderToStaticMarkup(<DevelopersView context={context} />);
    const positions = [
      "POST /api/v1/monitoring/sites.",
      "/verify.",
      "gives the status verified",
      "wait until the scan is completed",
      "with POST to /api/v1/monitoring/sites/{site_id}/policies.",
      "with PATCH to /api/v1/monitoring/sites/{site_id}",
      'data-copy-snippet="ci-workflow"',
    ].map((text) => html.indexOf(text));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
    // The API refuses a policy or a webhook without a request id.
    expect(html.match(/&quot;request_id&quot;: &quot;&lt;UUID&gt;&quot;/g)).toHaveLength(2);
    expect(html).toContain('id="developer-webhooks"');
    expect(html).toContain("x-isagentready-signature");
  });

  it("shows how to scan one page, on IsAgentReady only", () => {
    const html = renderToStaticMarkup(<DevelopersView context={context} />);
    const section = html.slice(html.indexOf('id="developer-page-scans"'));
    const positions = [
      "Scan one page",
      "/api/v2/page-scans",
      "poll_url",
      "Retry-After",
      "/api/v2/page-scans/latest",
      "scan_page",
      "get_page_results",
      "Everyone who knows the URL of the page can read its report.",
      'id="developer-protocols"',
    ].map((text) => section.indexOf(text));
    expect(positions).not.toContain(-1);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
    expect(pageScanDocs("isagentready", "nl")?.heading).toBe("Eén pagina scannen");
    expect(pageScanDocs("webmcpaudit", "en")).toBeNull();
  });
});
