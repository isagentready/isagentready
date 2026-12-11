/**
 * The XML sitemap. A port of `IsagentreadyWeb.SitemapController`. The text of each document
 * equals the Phoenix output byte for byte.
 */
import type { Post } from "../blog/posts.ts";
import type { ScannedDomain } from "./api-client.ts";
import { siteBaseUrl, type Site } from "../shell/site.ts";

const locales = ["en", "nl"] as const;
const scanChunkSize = 400;

export type SitemapInput = {
  readonly site: Site;
  readonly scannedDomains: ReadonlyArray<ScannedDomain>;
  /** The English posts, newest first. Empty when the site has no blog. */
  readonly posts: ReadonlyArray<Post>;
  readonly industrySlugs: ReadonlyArray<string>;
  readonly toolPaths: ReadonlyArray<string>;
  /** The stable ids of the current checkpoints. */
  readonly checkpointIds: ReadonlyArray<string>;
};

const date = (isoDateTime: string): string => isoDateTime.slice(0, 10);

const latestScanDate = (domains: ReadonlyArray<ScannedDomain>): string | null =>
  domains
    .flatMap((domain) => (domain.completedAt === null ? [] : [date(domain.completedAt)]))
    .toSorted()
    .at(-1) ?? null;

const latestBlogDate = (posts: ReadonlyArray<Post>): string | null =>
  posts
    .map((post) => post.updatedAt ?? post.publishedAt)
    .toSorted()
    .at(-1) ?? null;

const scanPageCount = (count: number): number =>
  count === 0 ? 0 : Math.floor((count + scanChunkSize - 1) / scanChunkSize);

const sitemapEntry = (url: string, lastmod: string | null): string =>
  lastmod === null
    ? `  <sitemap><loc>${url}</loc></sitemap>\n`
    : `  <sitemap><loc>${url}</loc><lastmod>${lastmod}</lastmod></sitemap>\n`;

/** `/sitemap.xml`: the sitemap index. */
export const sitemapIndex = (input: SitemapInput): string => {
  const base = siteBaseUrl(input.site);
  const scanDate = latestScanDate(input.scannedDomains);
  const staticDate =
    [scanDate, latestBlogDate(input.posts)]
      .filter((value): value is string => value !== null)
      .toSorted()
      .at(-1) ?? null;
  const pages = scanPageCount(input.scannedDomains.length);
  const entries = [
    sitemapEntry(`${base}/sitemaps/static.xml`, staticDate),
    ...Array.from({ length: pages }, (_, index) =>
      sitemapEntry(`${base}/sitemaps/scans-${index + 1}.xml`, scanDate),
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("")}</sitemapindex>`;
};

const urlEntry = (
  base: string,
  locale: string,
  path: string,
  changefreq: string,
  priority: string,
  lastmod: string | null,
): string => {
  const lastmodTag = lastmod === null ? "" : `\n    <lastmod>${lastmod}</lastmod>`;
  const alternates = locales
    .map(
      (alternate) =>
        `    <xhtml:link rel="alternate" hreflang="${alternate}" href="${base}/${alternate}${path}"/>`,
    )
    .join("\n");
  return `  <url>\n    <loc>${base}/${locale}${path}</loc>${lastmodTag}\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n${alternates}\n    <xhtml:link rel="alternate" hreflang="x-default" href="${base}/en${path}"/>\n  </url>\n`;
};

type Entry = readonly [path: string, changefreq: string, priority: string, lastmod: string | null];

const localized = (base: string, [path, changefreq, priority, lastmod]: Entry): string =>
  locales.map((locale) => urlEntry(base, locale, path, changefreq, priority, lastmod)).join("");

const urlset = (urls: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}</urlset>`;

/** `/sitemaps/static.xml`: the pages, the industry rankings and the blog posts. */
export const staticSitemap = (input: SitemapInput): string => {
  const base = siteBaseUrl(input.site);
  const scanDate = latestScanDate(input.scannedDomains);
  const main = input.site.key === "isagentready";
  const pages: ReadonlyArray<Entry> = [
    ["/", "daily", "1.0", scanDate],
    ["/rankings", "daily", "0.8", scanDate],
    ...(input.site.showCompare ? [["/compare", "weekly", "0.7", null] as const] : []),
    ...(input.site.showBlog
      ? [["/blog", "weekly", "0.8", latestBlogDate(input.posts)] as const]
      : []),
    ...(main
      ? [
          ["/developers", "monthly", "0.6", null] as const,
          ["/tools", "monthly", "0.6", null] as const,
          ...input.toolPaths.map((path): Entry => [path, "monthly", "0.6", null]),
          ["/methodology", "monthly", "0.6", null] as const,
          ...input.checkpointIds.map((id): Entry => [
            `/methodology/checkpoints/${id}`,
            "monthly",
            "0.5",
            null,
          ]),
        ]
      : []),
    ["/about", "monthly", "0.5", null],
    ["/contact", "monthly", "0.4", null],
    ["/privacy", "yearly", "0.3", null],
    ["/scanner-identity", "monthly", "0.4", null],
  ];
  const industries = input.industrySlugs.map((slug): Entry => [
    `/rankings/${slug}`,
    "daily",
    "0.7",
    scanDate,
  ]);
  const blog = input.posts.map((post): Entry => [
    `/blog/${post.slug}`,
    "monthly",
    "0.7",
    post.updatedAt ?? post.publishedAt,
  ]);
  return urlset([...pages, ...industries, ...blog].map((entry) => localized(base, entry)).join(""));
};

/** The 1-based page number of `scans-<n>.xml`, or null for any other filename. */
export const scanSitemapPage = (filename: string): number | null => {
  const match = /^scans-([1-9][0-9]*)\.xml$/.exec(filename);
  return match?.[1] === undefined ? null : Number(match[1]);
};

/** `/sitemaps/scans-<n>.xml`, or null when the page does not exist. */
export const scanSitemap = (input: SitemapInput, filename: string): string | null => {
  const page = scanSitemapPage(filename);
  if (page === null || page > scanPageCount(input.scannedDomains.length)) {
    return null;
  }
  const base = siteBaseUrl(input.site);
  return urlset(
    input.scannedDomains
      .slice((page - 1) * scanChunkSize, page * scanChunkSize)
      .map((domain) =>
        localized(base, [
          `/scan/${domain.domain}`,
          "weekly",
          "0.6",
          domain.completedAt === null ? null : date(domain.completedAt),
        ]),
      )
      .join(""),
  );
};
