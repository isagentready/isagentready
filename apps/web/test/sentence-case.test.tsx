// @vitest-environment happy-dom
/**
 * Guards every button, select option, action link and form label across English and Dutch routes
 * against Title Case and ALL-CAPS labels. Brand names, proper nouns and acronyms live in an
 * explicit allowlist.
 */
import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import type { RankingsView } from "@isagentready/rankings-page/model";
import { AppNav } from "@isagentready/ui/layout/app-nav";
import { Footer } from "@isagentready/ui/layout/footer";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { getPost, listPosts } from "../src/blog/posts.ts";
import { BenchmarkRouteView } from "../src/pages/benchmark-page.tsx";
import { CompareLoadView } from "../src/pages/compare-page.tsx";
import { InvalidLink, LegacyAccess, LinkConfirmation } from "../src/pages/monitoring/links.tsx";
import { MonitoringPage } from "../src/pages/monitoring/page.tsx";
import { RankingsRouteView } from "../src/pages/rankings-page.tsx";
import { MissingView, ScanFormView } from "../src/pages/scan/state-views.tsx";
import { CheckoutUnavailable } from "../src/pages/site-audit.tsx";
import { LlmsPage } from "../src/pages/tools/llms-page.tsx";
import { RobotsPage } from "../src/pages/tools/robots-page.tsx";
import { StructuredDataPage } from "../src/pages/tools/structured-data-page.tsx";
import { BlogPostView } from "../src/routes/$locale/blog/$slug.tsx";
import { BlogIndexView } from "../src/routes/$locale/blog/index.tsx";
import { ContactView } from "../src/routes/$locale/contact.tsx";
import { DevelopersView } from "../src/routes/$locale/developers.tsx";
import { PrivacyView } from "../src/routes/$locale/privacy.tsx";
import { defaultShellConfig, shellSite, type PageContext } from "../src/shell/context.ts";
import { NotFoundPage, ServerErrorPage } from "../src/shell/error-pages.tsx";
import { HomeTopRankings } from "../src/slots/home-rankings.tsx";

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);
afterEach(() => {
  activeLocale = "en";
});

/** Proper nouns, brand names, languages and technical acronyms allowed to keep capitals. */
const ALLOWED_CAPITALS = new Set([
  "A-B",
  "A-Z",
  "A2A",
  "AI",
  "AI-agents",
  "AI-crawlers",
  "AI-gereedheid",
  "Anthropic",
  "API",
  "API-sleutel",
  "ARIA",
  "Atom",
  "AVG",
  "B2B",
  "B2C",
  "Bart",
  "C",
  "ChatGPT",
  "CLI",
  "Claude",
  "Cloudflare",
  "Code",
  "Codex",
  "Copilot",
  "CSV",
  "Cursor",
  "D-F",
  "DNS",
  "Docker",
  "EN",
  "English",
  "EU",
  "FAQ",
  "GDPR",
  "Gemini",
  "GitHub",
  "Google",
  "HTML",
  "HTTP",
  "HTTPS",
  "ID",
  "IsAgentReady",
  "ISAGENTREADY",
  "JSON",
  "JSON-LD",
  "LinkedIn",
  "Markdown",
  "MCP",
  "MCP-server",
  "Nederlands",
  "NL",
  "OpenAI",
  "OpenAPI",
  "PDF",
  "PDF-rapport",
  "PostHog",
  "REST",
  "RSS",
  "SaaS",
  "Schema.org",
  "SDK",
  "Sentry",
  "SEO",
  "SSE",
  "Stripe",
  "URL",
  "URLs",
  "UTC",
  "Waardenburg",
  "WebMCP",
  "WebMCPAudit",
  "XML",
  "Z-A",
]);

const stripPunctuation = (word: string): string =>
  word.replace(/^["'([\u2018\u201c]+|["'),.!?:;\]\u2019\u201d\u2192\u2197]+$/g, "");

const isBadCasingToken = (token: string, index: number): boolean =>
  token.length > 1 &&
  !ALLOWED_CAPITALS.has(token) &&
  (/^[A-Z]{2,}$/.test(token) || (index > 0 && /^[A-Z][a-z]+$/.test(token)));

const findSegmentViolation = (segment: string): string | null => {
  const words = segment.trim().split(/\s+/).filter(Boolean);
  for (let index = 0; index < words.length; index++) {
    const token = stripPunctuation(words[index] ?? "");
    if (isBadCasingToken(token, index)) {
      return token;
    }
  }
  return null;
};

/**
 * Returns the offending word if `label` uses Title Case or ALL CAPS outside `ALLOWED_CAPITALS`.
 * Checks non-initial words in each sentence segment for Title Case, and every word for ALL CAPS.
 */
export const findCasingViolation = (label: string): string | null => {
  const normalized = label.replace(/\s+/g, " ").trim();
  for (const segment of normalized.split(/[.!?:\u00b7\n]+/)) {
    const hit = findSegmentViolation(segment);
    if (hit !== null) {
      return hit;
    }
  }
  return null;
};

const renderWithRouter = (element: ReactElement, pathname: string): string => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [pathname] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>{element}</RouterContextProvider>,
  );
};

const sampleRankingsView: RankingsView = {
  industry: null,
  params: { page: 1, sort: "score_desc", category: null, grade: null, search: "" },
  defaultCategory: null,
  categories: [
    { slug: "access-discovery", label: "Access and discovery" },
    { slug: "readable-content", label: "Readable content" },
    { slug: "interaction", label: "Interaction" },
    { slug: "agent-interfaces", label: "Agent interfaces" },
  ],
  grades: [
    { id: "high", label: "A-B", min: 70, max: 100, tone: "green" },
    { id: "mid", label: "C", min: 50, max: 69, tone: "orange" },
    { id: "low", label: "D-F", min: 0, max: 49, tone: "red" },
  ],
  industries: [
    { slug: "news", label: "News" },
    { slug: "saas", label: "SaaS" },
  ],
  stats: { total: 0, average: 0, green: 0, greenMinimum: 75 },
  total: 0,
  pages: 0,
  rows: [],
  topList: { total: 0, domains: [] },
};

const extractInteractiveLabels = (
  html: string,
): ReadonlyArray<{ readonly kind: string; readonly text: string; readonly uppercase: boolean }> => {
  const container = document.createElement("div");
  container.innerHTML = html;
  const results: Array<{
    readonly kind: string;
    readonly text: string;
    readonly uppercase: boolean;
  }> = [];
  const elements = container.querySelectorAll(
    "button, option, label, a.btn, a[class*='bg-primary']",
  );
  for (const el of elements) {
    // Skip brand logo links and raw code/icon-only controls.
    if (el.getAttribute("aria-label")?.includes("home")) continue;
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text === "") continue;
    const classes = (el.getAttribute("class") ?? "").split(/\s+/);
    const kind = el.tagName.toLowerCase();
    const hasUppercase = (kind === "button" || kind === "a") && classes.includes("uppercase");
    results.push({
      kind,
      text,
      uppercase: hasUppercase,
    });
  }
  return results;
};

const renderSurfaces = (locale: Locale): ReadonlyArray<readonly [string, string]> => {
  activeLocale = locale;
  const context: PageContext = { locale, shell: defaultShellConfig };
  const site = shellSite(defaultShellConfig);
  const posts = listPosts(locale);
  const firstPost = posts[0];
  const fullPost = firstPost === undefined ? undefined : getPost(locale, firstPost.slug);
  return [
    [
      "shell",
      renderWithRouter(
        <>
          <AppNav locale={locale} currentPath="/" siteConfig={site} />
          <Footer locale={locale} siteConfig={site} />
        </>,
        `/${locale}/`,
      ),
    ],
    [
      "error-404",
      renderToStaticMarkup(<NotFoundPage locale={locale} shell={defaultShellConfig} />),
    ],
    [
      "error-500",
      renderToStaticMarkup(<ServerErrorPage locale={locale} shell={defaultShellConfig} />),
    ],
    ["contact", renderWithRouter(<ContactView context={context} />, `/${locale}/contact`)],
    ["privacy", renderWithRouter(<PrivacyView context={context} />, `/${locale}/privacy`)],
    ["developers", renderWithRouter(<DevelopersView context={context} />, `/${locale}/developers`)],
    [
      "blog-index",
      renderWithRouter(
        <BlogIndexView context={context} tag={undefined} page={undefined} />,
        `/${locale}/blog`,
      ),
    ],
    ...(fullPost === undefined
      ? []
      : [
          [
            "blog-post",
            renderWithRouter(
              <BlogPostView context={context} post={fullPost} related={[]} />,
              `/${locale}/blog/${fullPost.slug}`,
            ),
          ] as const,
        ]),
    [
      "rankings-empty",
      renderWithRouter(
        <RankingsRouteView context={context} loaded={{ kind: "view", view: sampleRankingsView }} />,
        `/${locale}/rankings`,
      ),
    ],
    [
      "rankings-unknown",
      renderWithRouter(
        <RankingsRouteView context={context} loaded={{ kind: "not-found", status: 200 }} />,
        `/${locale}/rankings/unknown`,
      ),
    ],
    [
      "home-rankings",
      renderWithRouter(
        <HomeTopRankings
          locale={locale}
          load={{
            kind: "view",
            loadedAt: 0,
            view: {
              stats: { total: 0, average: 0, green: 0, greenMinimum: 75 },
              rows: [],
              categories: sampleRankingsView.categories,
              grades: sampleRankingsView.grades,
            },
          }}
        />,
        `/${locale}/`,
      ),
    ],
    [
      "compare",
      renderWithRouter(
        <CompareLoadView
          context={context}
          loaded={{ kind: "form", domainA: "", domainB: "", error: null }}
        />,
        `/${locale}/compare`,
      ),
    ],
    [
      "scan-views",
      renderWithRouter(
        <>
          <ScanFormView locale={locale} value="" error="" />
          <MissingView domain="example.com" locale={locale} />
        </>,
        `/${locale}/scan/example.com`,
      ),
    ],
    [
      "audits-unavailable",
      renderWithRouter(<CheckoutUnavailable locale={locale} />, `/${locale}/audits`),
    ],
    [
      "benchmark-empty",
      renderWithRouter(
        <BenchmarkRouteView context={context} loaded={{ kind: "empty" }} />,
        `/${locale}/research/state-of-agent-ready-web`,
      ),
    ],
    [
      "tools",
      renderWithRouter(
        <>
          <RobotsPage
            locale={locale}
            checkpointCount={defaultShellConfig.methodology.checkpointCount}
            initial={null}
          />
          <LlmsPage
            locale={locale}
            checkpointCount={defaultShellConfig.methodology.checkpointCount}
            initial={null}
          />
          <StructuredDataPage
            locale={locale}
            checkpointCount={defaultShellConfig.methodology.checkpointCount}
            initial={null}
          />
        </>,
        `/${locale}/tools`,
      ),
    ],
    [
      "monitoring",
      renderToStaticMarkup(
        <>
          <MonitoringPage
            locale={locale}
            data={{
              view: { _tag: "Acquisition", sessionSiteId: null },
              notice: null,
              posted: null,
              recoveryOpen: false,
              tab: "overview",
            }}
          />
          <MonitoringPage
            locale={locale}
            data={{ view: null, notice: null, posted: null, recoveryOpen: false, tab: "overview" }}
          />
          <LinkConfirmation
            kind="access"
            locale={locale}
            action={`/${locale}/monitoring/access`}
            ready
          />
          <InvalidLink locale={locale} />
          <LegacyAccess
            locale={locale}
            action={`/${locale}/monitoring/site-1/legacy-access`}
            state="form"
          />
        </>,
      ),
    ],
  ];
};

describe("sentence case for buttons and select options", () => {
  it("catches Title Case and ALL CAPS labels while allowing brand names", () => {
    expect(findCasingViolation("All Industries")).toBe("Industries");
    expect(findCasingViolation("Highest Score")).toBe("Score");
    expect(findCasingViolation("Scan a Website")).toBe("Website");
    expect(findCasingViolation("Scan Now")).toBe("Now");
    expect(findCasingViolation("BACK TO HOME")).toBe("BACK");

    expect(findCasingViolation("All industries")).toBeNull();
    expect(findCasingViolation("Highest score")).toBeNull();
    expect(findCasingViolation("Scan a website")).toBeNull();
    expect(findCasingViolation("Scan now")).toBeNull();
    expect(findCasingViolation("Back to home")).toBeNull();
    expect(findCasingViolation("Claude Code")).toBeNull();
    expect(findCasingViolation("Download JSON-LD")).toBeNull();
    expect(findCasingViolation("Open GitHub")).toBeNull();
  });

  it.each(["en", "nl"] as const)(
    "uses sentence case on every rendered button and select option in %s",
    (locale) => {
      const violations: Array<string> = [];
      for (const [surface, html] of renderSurfaces(locale)) {
        for (const item of extractInteractiveLabels(html)) {
          if (item.uppercase) {
            violations.push(`${surface} <${item.kind}> "${item.text}" has uppercase class`);
          }
          const badWord = findCasingViolation(item.text);
          if (badWord !== null) {
            violations.push(`${surface} <${item.kind}> "${item.text}" (word "${badWord}")`);
          }
        }
      }
      expect(violations).toEqual([]);
    },
  );
});
