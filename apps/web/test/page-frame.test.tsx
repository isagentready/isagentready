// @vitest-environment happy-dom
/**
 * The page frame: the analytics settings control in the footer, one header for each content
 * page, and a navigation that shows the scan breadcrumb only after the scan page has loaded.
 */
import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { Hero } from "@isagentready/ui/features/hero";
import { BenchmarkRouteView } from "../src/pages/benchmark-page.tsx";
import { ToolIntro } from "../src/pages/tools/parts.tsx";
import { BlogIndexView } from "../src/routes/$locale/blog/index.tsx";
import { ContactView } from "../src/routes/$locale/contact.tsx";
import { DevelopersView } from "../src/routes/$locale/developers.tsx";
import { PrivacyView } from "../src/routes/$locale/privacy.tsx";
import { AnalyticsConsent, AnalyticsSettingsButton } from "../src/shell/analytics.tsx";
import { NotFoundPage } from "../src/shell/error-pages.tsx";
import { defaultShellConfig, type PageContext } from "../src/shell/context.ts";
import { staticSitemap } from "../src/server/sitemap.ts";
import { sites } from "../src/shell/site.ts";
import { layoutState, PageFooter } from "../src/shell/page-layout.tsx";

const context: PageContext = { locale: "en", shell: defaultShellConfig };
const withAnalytics: PageContext = {
  locale: "nl",
  shell: {
    ...defaultShellConfig,
    analytics: { token: "phc_public_client_key", host: "https://eu.i.posthog.com" },
  },
};

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);
afterEach(() => {
  activeLocale = "en";
});

describe("the analytics settings control", () => {
  it("is not a fixed button on top of the page", () => {
    const html = renderToStaticMarkup(<AnalyticsConsent locale="en" />);
    expect(html).not.toContain("data-analytics-settings");
    expect(html.match(/\bfixed\b/g)).toHaveLength(1);
  });

  it("is a button in the legal links of the footer when analytics is on", () => {
    activeLocale = "nl";
    const html = renderToStaticMarkup(<PageFooter context={withAnalytics} />);
    const legal = /data-footer-navigation="legal"[\s\S]*?<\/ul>/.exec(html)?.[0] ?? "";
    expect(legal).toMatch(
      /<button[^>]*type="button"[^>]*data-analytics-settings=""[^>]*aria-controls="analytics-consent"[^>]*>Analyticsinstellingen<\/button>/,
    );
    expect(legal).not.toMatch(/\bfixed\b/);
  });

  it("shows only after the client marks the root element, and keeps its space before", () => {
    const css = readFileSync(path.join(import.meta.dirname, "../src/styles.css"), "utf8");
    expect(css).toMatch(/\n\[data-analytics-settings\] \{\s*visibility: hidden;\s*\}/);
    expect(css).toMatch(
      /:root\[data-analytics-controls\] \[data-analytics-settings\] \{\s*visibility: visible;/,
    );
    expect(css).not.toMatch(/\[data-analytics-settings\] \{\s*display: none/);
  });

  it("is in the footer of a 404 page when analytics is on", () => {
    const html = renderToStaticMarkup(<NotFoundPage locale="nl" shell={withAnalytics.shell} />);
    expect(html).toContain("data-analytics-settings");
  });

  it("takes the open state of the banner when a navigation renders a new footer", () => {
    const banner = document.createElement("section");
    banner.id = "analytics-consent";
    document.body.appendChild(banner);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(<AnalyticsSettingsButton locale="en" />);
    });
    expect(host.querySelector("[data-analytics-settings]")?.getAttribute("aria-expanded")).toBe(
      "true",
    );
    act(() => {
      root.unmount();
    });
    banner.hidden = true;
    const closed = createRoot(host);
    act(() => {
      closed.render(<AnalyticsSettingsButton locale="en" />);
    });
    expect(host.querySelector("[data-analytics-settings]")?.getAttribute("aria-expanded")).toBe(
      "false",
    );
    act(() => {
      closed.unmount();
    });
    banner.remove();
    host.remove();
  });

  it("is absent from the footer when the stage has no analytics", () => {
    expect(renderToStaticMarkup(<PageFooter context={context} />)).not.toContain(
      "data-analytics-settings",
    );
  });
});

const headerOf = (html: string): string =>
  /<header data-page-header=""[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";

// The error pages keep their own centered status layout, and the rankings keep a compact header
// above the dense table. The other content pages share one header.
const contentPages: ReadonlyArray<readonly [string, () => ReactElement]> = [
  ["contact", () => <ContactView context={context} />],
  ["privacy", () => <PrivacyView context={context} />],
  ["developers", () => <DevelopersView context={context} />],
  ["blog", () => <BlogIndexView context={context} tag={undefined} page={undefined} />],
  ["research", () => <BenchmarkRouteView context={context} loaded={{ kind: "empty" }} />],
  [
    "tool",
    () => (
      <ToolIntro locale="en" headingId="tool-heading" title="Robots.txt tester" intro="Intro" />
    ),
  ],
];

describe("the header of a content page", () => {
  it.each(contentPages)("%s puts its h1 in the shared page header", (_name, page) => {
    const html = renderToStaticMarkup(page());
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    const header = headerOf(html);
    expect(header).toContain('class="relative pt-10 sm:pt-16');
    expect(header).toMatch(/<h1[^>]*class="text-editorial-heading text-4xl sm:text-5xl"/);
  });

  it("puts the back link of a tool page in the top space, so the title keeps the offset", () => {
    const header = headerOf(
      renderToStaticMarkup(
        <ToolIntro locale="en" headingId="tool-heading" title="Robots.txt tester" intro="Intro" />,
      ),
    );
    expect(header).toMatch(/<div class="absolute inset-x-0 top-2[^"]*">[\s\S]*href="\/en\/tools"/);
  });

  it("gives each lead the same size", () => {
    for (const [, page] of contentPages) {
      const lead = /<\/h1>\s*<p class="([^"]*)"/.exec(headerOf(renderToStaticMarkup(page())));
      if (lead !== null) {
        expect(lead[1]).toBe("mt-4 max-w-2xl text-lg leading-relaxed text-base-content/80");
      }
    }
  });
});

const match = (routeId: string, context: object, pathname = "/en") => ({
  routeId,
  pathname,
  context,
});

describe("the navigation during a pending navigation", () => {
  const layout = match("/$locale", { locale: "en", shell: defaultShellConfig });

  it("keeps the scan breadcrumb path of the page on screen until the scan page has loaded", () => {
    const state = layoutState({
      matches: [layout, match("/$locale/", {})],
      location: { pathname: "/en/scan/iana.org" },
      resolvedLocation: { pathname: "/en/" },
    });
    expect(state.screenPath).toBe("/");
  });

  it("keeps the new location for the other parts, such as the lead link renderer", () => {
    const state = layoutState({
      matches: [layout, match("/$locale/scan/$", {})],
      location: { pathname: "/en/scan/iana.org" },
      resolvedLocation: { pathname: "/en/tools" },
    });
    expect(state.path).toBe("/scan/iana.org");
    expect(state.pathname).toBe("/en/scan/iana.org");
  });

  it("uses the location on the first render, which has no resolved location", () => {
    const state = layoutState({
      matches: [layout],
      location: { pathname: "/en/about" },
      resolvedLocation: undefined,
    });
    expect(state.path).toBe("/about");
    expect(state.screenPath).toBe("/about");
  });

  it("takes the analytics page and its key from the rendered route, not the location", () => {
    const state = layoutState({
      matches: [layout, match("/$locale/about", {}, "/en/about")],
      location: { pathname: "/en/scan/iana.org" },
      resolvedLocation: { pathname: "/en/about" },
    });
    expect(state.page).toEqual({ path: "/en/about", locale: "en" });
    expect(state.pageKey).toBe("/en/about");
    const loaded = layoutState({
      matches: [layout, match("/$locale/scan/$", {}, "/en/scan/iana.org")],
      location: { pathname: "/en/scan/iana.org" },
      resolvedLocation: { pathname: "/en/about" },
    });
    expect(loaded.page).toEqual({ path: "/en/scan", locale: "en" });
    expect(loaded.pageKey).toBe("/en/scan/iana.org");
  });

  it("gives a not-found page no analytics page", () => {
    const location = { pathname: "/en/rankings/missing/extra" };
    const global = layoutState({
      matches: [{ ...layout, _notFound: true }],
      location,
      resolvedLocation: location,
    });
    expect(global.page).toBeNull();
    const thrown = layoutState({
      matches: [layout, { ...match("/$locale/rankings/$industry", {}), status: "notFound" }],
      location,
      resolvedLocation: location,
    });
    expect(thrown.page).toBeNull();
    const returned = layoutState({
      matches: [
        layout,
        { ...match("/$locale/scan/$", {}, "/en/scan/a/b"), loaderData: { notFound: true } },
      ],
      location,
      resolvedLocation: location,
    });
    expect(returned.page).toBeNull();
  });
});

describe("the hero of a landing page on a phone", () => {
  it("has less space above the title and keeps the title off the screen edges", () => {
    const html = renderToStaticMarkup(
      <Hero size="lg" editorial title="Is your website ready for AI agents?">
        <form />
      </Hero>,
    );
    expect(html).toMatch(/<section class="[^"]*\bpt-12 pb-20 sm:py-28 md:py-40\b/);
    expect(html).toMatch(/<h1 class="[^"]*\bpx-2 sm:px-0\b/);
  });
});

describe("the research page without a published report", () => {
  const research = "/research/state-of-agent-ready-web";

  it("is not in the navigation, the sitemap or llms.txt", () => {
    expect(renderToStaticMarkup(<PageFooter context={context} />)).not.toContain(research);
    const sitemap = staticSitemap({
      site: sites.isagentready,
      scannedDomains: [],
      posts: [],
      industrySlugs: [],
      toolPaths: [],
      checkpointIds: [],
    });
    expect(sitemap).not.toContain(research);
    const llms = readFileSync(path.join(import.meta.dirname, "../public/llms.txt"), "utf8");
    expect(llms).not.toContain(research);
  });
});
