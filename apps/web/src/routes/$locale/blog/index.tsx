import { m, type Locale } from "@isagentready/i18n";
import { DisplayHeading } from "@isagentready/ui/atoms/display-heading";
import { Pagination } from "@isagentready/ui/atoms/pagination";
import { NavCard } from "@isagentready/ui/cards/nav-card";
import { Button } from "@isagentready/ui/core/button";
import { BlogCard, formatBlogTag } from "@isagentready/ui/features/blog-card";
import { EmptyState } from "@isagentready/ui/features/empty-state";
import { SectionHeading } from "@isagentready/ui/features/section-heading";
import { Link } from "@isagentready/ui/link";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { listPosts, listTags, type Post } from "../../../blog/posts.ts";
import { shellSite, type PageContext } from "../../../shell/context.ts";
import { breadcrumbList, notFoundHead, pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl, sites } from "../../../shell/site.ts";

/** The blog index page with tag filters and pagination. */
const perPage = 10;

type BlogSearch = { readonly tag?: string | undefined; readonly page?: string | undefined };

const blogFilterCopy = {
  en: {
    navLabel: "Filter articles by topic",
    resetFilter: "Show all articles",
  },
  nl: {
    navLabel: "Filter artikelen op onderwerp",
    resetFilter: "Toon alle artikelen",
  },
} as const;

const pillClass = (active: boolean): string =>
  [
    "inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold transition-all duration-200",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    active
      ? "bg-primary text-primary-content shadow-sm"
      : "bg-base-content/5 text-base-content/70 hover:bg-base-content/10 hover:text-base-content",
  ].join(" ");

/** `parse_page/1`: the page number, at least 1. Phoenix fails on a value that is not a number. */
const pageNumber = (page: string | undefined): number => {
  const parsed = Number.parseInt(page ?? "1", 10);
  return Number.isNaN(parsed) ? 1 : Math.max(1, parsed);
};

type Listing = {
  readonly entries: ReadonlyArray<Post>;
  readonly page: number;
  readonly totalPages: number;
};

const listing = (posts: ReadonlyArray<Post>, tag: string | undefined, page: number): Listing => {
  const filtered = tag === undefined ? posts : posts.filter((post) => post.tags.includes(tag));
  return {
    entries: filtered.slice((page - 1) * perPage, page * perPage),
    page,
    totalPages: Math.max(1, Math.ceil(filtered.length / perPage)),
  };
};

/** A group of cards. An empty group renders nothing, as the `:if` of the template. */
const CardGroup = ({
  locale,
  posts,
  size,
  className,
}: {
  readonly locale: string;
  readonly posts: ReadonlyArray<Post>;
  readonly size: "md" | "sm";
  readonly className: string;
}): ReactElement | null =>
  posts.length === 0 ? null : (
    <div className={className}>
      {posts.map((post) => (
        <BlogCard
          key={post.slug}
          editorial
          id={`blog-${post.slug}`}
          post={post}
          locale={locale}
          size={size}
        />
      ))}
    </div>
  );

/** Page 1 has the featured layout: one large card, two medium cards, then compact cards. */
const FeaturedPosts = ({
  locale,
  featured,
  rest,
}: {
  readonly locale: string;
  readonly featured: Post;
  readonly rest: ReadonlyArray<Post>;
}): ReactElement => (
  <>
    <BlogCard editorial id={`blog-${featured.slug}`} post={featured} locale={locale} size="lg" />
    <CardGroup
      locale={locale}
      posts={rest.slice(0, 2)}
      size="md"
      className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4"
    />
    <CardGroup locale={locale} posts={rest.slice(2)} size="sm" className="space-y-3 mt-4" />
  </>
);

const Posts = ({
  locale,
  result,
}: {
  readonly locale: string;
  readonly result: Listing;
}): ReactElement | null => {
  const [featured, ...rest] = result.entries;
  if (featured === undefined || result.page !== 1) {
    return (
      <CardGroup
        locale={locale}
        posts={result.entries}
        size="md"
        className="grid grid-cols-1 md:grid-cols-2 gap-4"
      />
    );
  }
  return <FeaturedPosts locale={locale} featured={featured} rest={rest} />;
};

export const BlogIndexView = ({
  context,
  tag,
  page,
}: {
  readonly context: PageContext;
  readonly tag: string | undefined;
  readonly page: string | undefined;
}): ReactElement => {
  const { locale } = context;
  const posts = listPosts(locale);
  const result = listing(posts, tag, pageNumber(page));
  const blog = `/${locale}/blog`;
  const copy = blogFilterCopy[locale];
  const tagCounts = new Map<string, number>();
  for (const post of posts) {
    for (const item of post.tags) {
      tagCounts.set(item, (tagCounts.get(item) ?? 0) + 1);
    }
  }
  return (
    <>
      <section className="content-product px-4 sm:px-6 py-10 sm:py-16">
        <div className="mb-10 sm:mb-14">
          <DisplayHeading level="h1" size="lg" editorial>
            {m.default_blog_59fc08a3()}
          </DisplayHeading>
          <p className="mt-3 text-base-content/65 max-w-lg text-sm sm:text-base leading-relaxed">
            {m.default_articles_about_ai_agent_readiness_web_3258154e()}
          </p>
        </div>
        <nav aria-label={copy.navLabel} className="flex flex-wrap gap-2 mb-10">
          <Link
            href={blog}
            aria-current={tag === undefined ? "true" : undefined}
            className={pillClass(tag === undefined)}
          >
            <span>{m.default_all_be0bca06()}</span>
            <span
              className={
                tag === undefined
                  ? "tabular-nums text-primary-content/85"
                  : "tabular-nums text-base-content/65"
              }
            >
              {posts.length}
            </span>
          </Link>
          {listTags().map((item) => (
            <Link
              key={item}
              href={`${blog}?tag=${item}`}
              aria-current={tag === item ? "true" : undefined}
              className={pillClass(tag === item)}
            >
              <span>{formatBlogTag(item, locale)}</span>
              <span
                className={
                  tag === item
                    ? "tabular-nums text-primary-content/85"
                    : "tabular-nums text-base-content/65"
                }
              >
                {tagCounts.get(item) ?? 0}
              </span>
            </Link>
          ))}
        </nav>
        {result.entries.length === 0 && (
          <EmptyState
            editorial
            headingLevel="h2"
            icon="ph-article-bold"
            title={m.default_no_posts_found_8bea1f33()}
            description={m.default_no_articles_match_this_filter_try_9a4a42b5()}
          >
            {tag !== undefined && (
              <Button href={blog} variant="outline" size="sm">
                {copy.resetFilter}
              </Button>
            )}
          </EmptyState>
        )}
        <Posts locale={locale} result={result} />
        {result.totalPages > 1 && (
          <div className="mt-12 flex justify-center">
            <Pagination
              page={result.page}
              totalPages={result.totalPages}
              baseUrl={tag === undefined ? blog : `${blog}?tag=${tag}`}
            />
          </div>
        )}
      </section>

      <section className="content-product px-4 sm:px-6 py-16">
        <SectionHeading
          size="sm"
          editorial
          subtitle={m.default_explore_the_checks_behind_measured_stable_480dfba3()}
        >
          {m.default_explore_more_f8edd273()}
        </SectionHeading>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <NavCard
            editorial
            label={m.default_test_your_site_1bfe2bdd()}
            heading={m.web_scan_now_1d74dd36()}
            href={`/${locale}/`}
          >
            {m.web_enter_your_url_and_get_a_ce3c3ae1()}
          </NavCard>
          <NavCard
            editorial
            label={m.default_see_who_leads_3fdf9939()}
            heading={m.default_rankings_5b47265c()}
            href={`/${locale}/rankings`}
          >
            {m.default_see_how_top_websites_score_across_09d5392a()}
          </NavCard>
          <NavCard
            editorial
            label={m.default_learn_more_4fe7de88()}
            heading={m.default_about_82b26a00()}
            href={`/${locale}/about`}
          >
            {m.default_why_ai_agent_readiness_matters_and_486d2eb6()}
          </NavCard>
        </div>
      </section>

      <PageFooter context={context} />
    </>
  );
};

const BlogIndex = (): ReactElement => {
  const context = Route.useRouteContext();
  const { tag, page } = Route.useSearch();
  return <BlogIndexView context={context} tag={tag} page={page} />;
};

/** The router decodes `true`, `false` and numbers, so a query value comes back as a string here. */
const searchString = (value: unknown): string | undefined =>
  ["string", "number", "boolean"].includes(typeof value) ? String(value) : undefined;

/**
 * `?page=1` redirects to the canonical URL without the page parameter. A page after the last
 * page is a real 404, so the page links cannot lead a crawler on without end.
 */
const pageGuard = (locale: Locale, search: BlogSearch) => {
  if (search.page === "1") {
    const query = search.tag === undefined ? "" : `?tag=${encodeURIComponent(search.tag)}`;
    return redirect({ href: `/${locale}/blog${query}`, statusCode: 302 });
  }
  const result = listing(listPosts(locale), search.tag, pageNumber(search.page));
  return result.page > result.totalPages ? notFound() : undefined;
};

export const Route = createFileRoute("/$locale/blog/")({
  validateSearch: (raw: Record<string, unknown>): BlogSearch => ({
    tag: searchString(raw["tag"]),
    page: searchString(raw["page"]),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, context, deps }) =>
    shellSite(context.shell).key === "webmcpaudit"
      ? redirect({
          href: `${siteBaseUrl(sites.isagentready)}/${params.locale}/blog`,
          statusCode: 302,
        })
      : pageGuard(params.locale, deps),
  head: ({ match }) => {
    if (match.status === "notFound") {
      return notFoundHead(match);
    }
    const { locale } = match.context;
    const main = sites.isagentready;
    return pageHead(match, {
      pageTitle: m.default_blog_59fc08a3(),
      seo: {
        title: m.default_blog_59fc08a3(),
        description: m.default_articles_about_ai_agent_readiness_web_a737e52c(),
        url: localeUrl(main, locale, "/blog"),
        robots: match.search.tag === undefined ? "index, follow" : "noindex, follow",
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), localeUrl(main, locale, "/")],
            [m.default_blog_59fc08a3(), localeUrl(main, locale, "/blog")],
          ]),
        ],
      },
    });
  },
  component: BlogIndex,
});
