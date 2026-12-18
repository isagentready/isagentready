/**
 * The document head of a page. A port of the head of `root.html.heex` and of
 * `IsagentreadyWeb.SEO`. Each page route calls `pageHead` from its `head` option.
 */
import { SHARE_IMAGE_PATH } from "@isagentready/rendering/keys";
import { m, type Locale } from "@isagentready/i18n";
import type { AnyRouteMatch } from "@tanstack/react-router";
import { headLinks } from "./agent-resources.ts";
import { shellSite, type PageContext } from "./context.ts";
import { htmlSafeJson } from "./json.ts";
import { siteBaseUrl, type Site } from "./site.ts";

/** One node of the JSON-LD `@graph`. */
export type JsonLdNode = Readonly<Record<string, unknown>>;

/** The SEO values of a page. Each value that is absent takes the default of Phoenix. */
type PageSeo = {
  /** The title of the Open Graph and Twitter tags. The site name follows it. */
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  /** The absolute canonical URL. The default is the base URL of the site. */
  readonly url?: string | undefined;
  readonly ogImage?: string | undefined;
  readonly ogType?: "website" | "article" | undefined;
  readonly robots?: string | undefined;
  /** Nodes that the site graph gets after its own nodes. */
  readonly jsonLd?: ReadonlyArray<JsonLdNode> | undefined;
};

type PageHeadInput = {
  /** The text of `<title>`. The site tagline follows it. */
  readonly pageTitle?: string | undefined;
  readonly seo?: PageSeo | undefined;
  /** The URLs of font files that this page uses above the fold, in addition to the root preloads. */
  readonly fontPreloads?: ReadonlyArray<string> | undefined;
};

type HeadMatch = {
  readonly context: PageContext;
  readonly pathname: string;
  readonly status?: string | undefined;
};

export type Head = {
  readonly meta: NonNullable<AnyRouteMatch["meta"]>;
  readonly links: NonNullable<AnyRouteMatch["links"]>;
  readonly scripts: NonNullable<AnyRouteMatch["headScripts"]>;
};

const defaultDescription = (): string => m.web_scan_your_website_for_ai_agent_66e63704();

/**
 * The path without the locale prefix, as `current_path` in Phoenix. The path of an index route
 * ends with a slash in the router, so the slash goes, except for the root.
 */
export const pathWithoutLocale = (pathname: string, locale: string): string => {
  const rest = pathname.startsWith(`/${locale}`) ? pathname.slice(locale.length + 1) : pathname;
  const trimmed = rest.length > 1 && rest.endsWith("/") ? rest.slice(0, -1) : rest;
  return trimmed === "" ? "/" : trimmed;
};

/** The `<title>` text: the page title, then the tagline unless the title is the tagline. */
export const documentTitle = (site: Site, pageTitle: string | undefined): string => {
  const tagline = site.tagline();
  return pageTitle === tagline ? tagline : `${pageTitle ?? site.name} · ${tagline}`;
};

/** A Schema.org BreadcrumbList from `[name, url]` pairs. */
export const breadcrumbList = (crumbs: ReadonlyArray<readonly [string, string]>): JsonLdNode => ({
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map(([name, item], index) => ({
    "@type": "ListItem",
    position: index + 1,
    name,
    item,
  })),
});

/** The author node. Its `@id` always uses the main site, as `Isagentready.Author` does. */
const authorJsonLd: JsonLdNode = {
  "@type": "Person",
  "@id": "https://isagentready.com/#bart",
  name: "Bart Waardenburg",
  description:
    "Dutch full-stack engineer based in The Hague who tracks emerging AI agent standards (MCP, A2A, WebMCP, agents.json) and built IsAgentReady to measure website readiness for them.",
  url: "https://waardenburg.dev",
  sameAs: [
    "https://www.linkedin.com/in/bartwaardenburg",
    "https://github.com/BartWaardenburg",
    "https://waardenburg.dev",
  ],
  jobTitle: "AI Agent Readiness Expert & Founder of IsAgentReady",
  knowsAbout: [
    "AI Agent Readiness",
    "Answer Engine Optimization",
    "Model Context Protocol",
    "WebMCP",
    "Agent-to-Agent Protocol",
    "agents.json",
    "Web Standards",
  ],
};

const today = (): string => new Date().toISOString().slice(0, 10);

/** The JSON-LD graph of the site, then the nodes of the page. */
const siteJsonLd = (
  context: PageContext,
  pageNodes: ReadonlyArray<JsonLdNode>,
): Readonly<Record<string, unknown>> => {
  const site = shellSite(context.shell);
  const base = siteBaseUrl(site);
  const { locale } = context;
  const contactPoint: Record<string, unknown> = {
    "@type": "ContactPoint",
    contactType: "customer support",
    url: `${base}/${locale}/contact`,
    availableLanguage: ["en", "nl"],
  };
  const email = context.shell.contactEmail;
  return {
    "@context": "https://schema.org",
    "@graph": [
      authorJsonLd,
      {
        "@type": "Organization",
        "@id": `${base}/#organization`,
        name: site.name,
        description: `${site.name} scans websites for AI agent readiness across discovery, structured data, semantics, agent protocols and security, and publishes public rankings and monitoring.`,
        url: base,
        logo: `${base}/android-chrome-512x512.png`,
        founder: { "@id": `${base}/#bart` },
        contactPoint: email === null || email === "" ? contactPoint : { ...contactPoint, email },
        address: {
          "@type": "PostalAddress",
          addressLocality: "The Hague",
          addressRegion: "South Holland",
          addressCountry: "NL",
        },
      },
      {
        "@type": "WebSite",
        "@id": `${base}/#website`,
        name: site.name,
        url: base,
        inLanguage: ["en", "nl"],
        publisher: { "@id": `${base}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: { "@type": "EntryPoint", urlTemplate: `${base}/${locale}/scan/{domain}` },
          "query-input": "required name=domain",
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${base}/#webapp`,
        name: `${site.name} ${site.tagline()}`,
        url: base,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Any",
        datePublished: "2025-05-01",
        dateModified: today(),
        author: { "@id": `${base}/#bart` },
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        provider: { "@id": `${base}/#organization` },
      },
      ...pageNodes,
    ],
  };
};

const ogLocale = (locale: Locale): string => (locale === "nl" ? "nl_NL" : "en_US");

/**
 * Builds the head of a page from its data. Call it from the `head` option of a route below
 * `/$locale`: `head: ({ match }) => pageHead(match, { pageTitle, seo })`.
 */
export const pageHead = (match: HeadMatch, input: PageHeadInput = {}): Head => {
  if (match.status === "error") {
    return serverErrorHead(match);
  }
  const { context } = match;
  const { locale } = context;
  const site = shellSite(context.shell);
  const base = siteBaseUrl(site);
  const seo = input.seo ?? {};
  const path = pathWithoutLocale(match.pathname, locale);
  const description = seo.description ?? defaultDescription();
  const url = seo.url ?? base;
  const ogImage = seo.ogImage ?? `${base}${SHARE_IMAGE_PATH[site.key]}`;
  const ogType = seo.ogType ?? "website";
  const socialTitle =
    seo.title === undefined
      ? `${site.name} - ${m.web_ai_agent_readiness_scanner_24c27c62()}`
      : `${seo.title} · ${site.name}`;
  return {
    meta: [
      { title: documentTitle(site, input.pageTitle) },
      { name: "description", content: description },
      { name: "robots", content: seo.robots ?? "index, follow" },
      ...(ogType === "article" ? [{ name: "author", content: "Bart Waardenburg" }] : []),
      { property: "og:type", content: ogType },
      { property: "og:site_name", content: site.name },
      { property: "og:locale", content: ogLocale(locale) },
      { property: "og:locale:alternate", content: ogLocale(locale === "nl" ? "en" : "nl") },
      { property: "og:title", content: socialTitle },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { property: "og:image", content: ogImage },
      { property: "og:image:width", content: "2400" },
      { property: "og:image:height", content: "1260" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: socialTitle },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: ogImage },
    ],
    links: [
      { rel: "canonical", href: url },
      { rel: "alternate", hrefLang: "en", href: `${base}/en${path}` },
      { rel: "alternate", hrefLang: "nl", href: `${base}/nl${path}` },
      { rel: "alternate", hrefLang: "x-default", href: `${base}/en${path}` },
      ...headLinks.map((resource) => ({
        rel: resource.rel ?? undefined,
        type: resource.type,
        href: resource.path,
      })),
      {
        rel: "alternate",
        type: "application/atom+xml",
        title: `${site.name} Blog`,
        href: `/${locale}/feed.xml`,
      },
      ...(input.fontPreloads ?? []).map((href) => ({
        rel: "preload",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous" as const,
        href,
      })),
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: htmlSafeJson(siteJsonLd(context, seo.jsonLd ?? [])),
      },
    ],
  };
};

/** The document head for a 404 response. */
export const notFoundHead = (match: HeadMatch): Head =>
  pageHead(
    { context: match.context, pathname: match.pathname },
    {
      pageTitle: m.web_page_not_found_0b8d46ad(),
      seo: { robots: "noindex, follow" },
    },
  );

/** The document head for a 500 error response. */
export const serverErrorHead = (match: HeadMatch): Head =>
  pageHead(
    { context: match.context, pathname: match.pathname },
    {
      pageTitle: m.web_server_error_fb449e16(),
      seo: { robots: "noindex, follow" },
    },
  );
