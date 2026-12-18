import { m, type Locale } from "@isagentready/i18n";
import { formatBlogTag } from "@isagentready/ui/features/blog-card";
import {
  BlogFeature,
  BlogRows,
  BlogSideCard,
  BlogTagFeature,
  BlogTagRows,
  BlogTile,
} from "@isagentready/ui/features/blog-list";
import { Link } from "@isagentready/ui/link";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { BlogPagination } from "../../../blog/blog-pagination.tsx";
import { listPosts, listTags, type Post } from "../../../blog/posts.ts";
import {
  Breadcrumb,
  ExploreSection,
  focusRing,
  pageColumn,
  pageLead,
  pageTitle,
  panel,
} from "../../../pages/sections.tsx";
import { shellSite, type PageContext } from "../../../shell/context.ts";
import { breadcrumbList, notFoundHead, pageHead } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl, sites } from "../../../shell/site.ts";

/** The blog index page with tag filters and pagination. */
const perPage = 10;

type BlogSearch = { readonly tag?: string | undefined; readonly page?: string | undefined };

const filterPill = (active: boolean): string =>
  [
    "relative inline-flex items-center gap-1.5 rounded-full px-4 py-[9px] text-[13px] leading-4 transition-colors duration-200",
    "pointer-coarse:after:absolute pointer-coarse:after:-inset-y-[5px] pointer-coarse:after:inset-x-0 pointer-coarse:after:content-['']",
    focusRing,
    active ? "bg-primary text-primary-content" : "bg-base-content/5 hover:bg-base-content/10",
  ].join(" ");

const FilterLink = ({
  href,
  label,
  count,
  active,
}: {
  readonly href: string;
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
}): ReactElement => (
  <Link href={href} aria-current={active ? "true" : undefined} className={filterPill(active)}>
    <span className="font-semibold">{label}</span>
    <span
      className={`font-medium tabular-nums ${active ? "text-primary-content/85" : "text-muted"}`}
    >
      {count}
    </span>
  </Link>
);

/** The topics with the number of posts of each topic. */
const TopicFilter = ({
  locale,
  posts,
  tag,
}: {
  readonly locale: Locale;
  readonly posts: ReadonlyArray<Post>;
  readonly tag: string | undefined;
}): ReactElement => {
  const blog = `/${locale}/blog`;
  return (
    <nav
      aria-label={m.web_filter_articles_by_topic_ad4bcb2e()}
      className="mt-8 flex flex-wrap gap-2 pointer-coarse:gap-y-3 sm:mt-10"
    >
      <FilterLink
        href={blog}
        label={m.default_all_be0bca06()}
        count={posts.length}
        active={tag === undefined}
      />
      {listTags().map((item) => (
        <FilterLink
          key={item}
          href={`${blog}?tag=${item}`}
          label={formatBlogTag(item, locale)}
          count={posts.filter((post) => post.tags.includes(item)).length}
          active={tag === item}
        />
      ))}
    </nav>
  );
};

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

type PostsProps = { readonly locale: Locale; readonly posts: ReadonlyArray<Post> };

/** The first page without a filter: one dark card, two cards next to it, then rows. */
const FirstPage = ({ locale, posts }: PostsProps): ReactElement => {
  const side = posts.slice(1, 3);
  const rows = posts.slice(3);
  return (
    <>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,704px)_minmax(0,1fr)] lg:gap-6">
        {posts.slice(0, 1).map((post) => (
          <BlogFeature key={post.slug} post={post} locale={locale} />
        ))}
        <div className="flex flex-col gap-4 lg:gap-6">
          {side.map((post) => (
            <BlogSideCard key={post.slug} post={post} locale={locale} />
          ))}
        </div>
      </div>
      {rows.length > 0 && (
        <div className="mt-8 sm:mt-10">
          <BlogRows posts={rows} locale={locale} />
        </div>
      )}
    </>
  );
};

/** The first page of a topic: one narrow dark card next to compact rows. */
const FirstTagPage = ({ locale, posts }: PostsProps): ReactElement => (
  <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-8">
    {posts.slice(0, 1).map((post) => (
      <BlogTagFeature key={post.slug} post={post} locale={locale} />
    ))}
    {posts.length > 1 && <BlogTagRows posts={posts.slice(1)} locale={locale} />}
  </div>
);

/** A later page: equal cards, without a featured post. */
const LaterPage = ({ locale, posts }: PostsProps): ReactElement => (
  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
    {posts.map((post) => (
      <BlogTile key={post.slug} post={post} locale={locale} />
    ))}
  </div>
);

const NoPosts = ({ locale }: { readonly locale: Locale }): ReactElement => (
  <div className={`flex flex-col items-center gap-3.5 px-6 py-14 text-center ${panel}`}>
    <span className="flex size-14 items-center justify-center rounded-full bg-base-300">
      <span className="ph-article size-6" aria-hidden="true" />
    </span>
    <h2 className="font-display text-2xl leading-[30px] font-extrabold tracking-[-0.02em] sm:text-[28px] sm:leading-[34px]">
      {m.default_no_posts_found_8bea1f33()}
    </h2>
    <p className="text-[15px] leading-[22px] text-muted">
      {m.default_no_articles_match_this_filter_try_9a4a42b5()}
    </p>
    <Link
      href={`/${locale}/blog`}
      className={`inline-flex h-10 items-center rounded-full border border-(--field-border) px-[18px] text-sm leading-[18px] font-semibold transition-colors duration-200 hover:bg-base-content/5 pointer-coarse:h-11 ${focusRing}`}
    >
      {m.web_show_all_articles_cb0b2c08()}
    </Link>
  </div>
);

const Posts = ({
  locale,
  result,
  tag,
}: {
  readonly locale: Locale;
  readonly result: Listing;
  readonly tag: string | undefined;
}): ReactElement => {
  if (result.entries.length === 0) {
    return <NoPosts locale={locale} />;
  }
  if (result.page > 1) {
    return <LaterPage locale={locale} posts={result.entries} />;
  }
  return tag === undefined ? (
    <FirstPage locale={locale} posts={result.entries} />
  ) : (
    <FirstTagPage locale={locale} posts={result.entries} />
  );
};

/** The title of the blog with the link to the RSS feed. */
const BlogHeader = ({ locale }: { readonly locale: Locale }): ReactElement => {
  const feed = `/${locale}/feed.xml`;
  return (
    <header
      data-page-header=""
      className="flex flex-col items-start gap-5 pt-8 sm:pt-14 lg:flex-row lg:items-end lg:justify-between lg:gap-12"
    >
      <div className="flex max-w-[640px] flex-col gap-4">
        <Breadcrumb locale={locale} current={m.default_blog_59fc08a3()} />
        <h1 className={pageTitle}>{m.default_blog_59fc08a3()}</h1>
        <p className={pageLead}>{m.default_articles_about_ai_agent_readiness_web_3258154e()}</p>
      </div>
      <a
        href={feed}
        aria-label={`${m.web_rss_feed_of_the_blog_6dacffdd()}: ${feed}`}
        className={`inline-flex shrink-0 items-center gap-2 rounded-full border border-(--field-border) px-3.5 py-2 transition-colors duration-200 hover:bg-base-content/5 pointer-coarse:min-h-11 ${focusRing}`}
      >
        <span className="ph-rss-bold size-4 text-accent" aria-hidden="true" />
        <span className="font-mono text-[13px] leading-4">{feed}</span>
      </a>
    </header>
  );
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
  return (
    <>
      <div className={`${pageColumn} pb-10`}>
        <BlogHeader locale={locale} />
        <TopicFilter locale={locale} posts={posts} tag={tag} />
        <section aria-label={m.default_blog_59fc08a3()} className="mt-8 sm:mt-10">
          <Posts locale={locale} result={result} tag={tag} />
          <BlogPagination
            page={result.page}
            totalPages={result.totalPages}
            baseUrl={tag === undefined ? blog : `${blog}?tag=${tag}`}
          />
        </section>
        <ExploreSection
          subtitle={m.default_explore_the_checks_behind_measured_stable_480dfba3()}
          links={[
            {
              heading: m.web_scan_now_1d74dd36(),
              href: `/${locale}/`,
              text: m.web_enter_your_url_and_get_a_ce3c3ae1(),
            },
            {
              heading: m.default_rankings_5b47265c(),
              href: `/${locale}/rankings`,
              text: m.default_see_how_top_websites_score_across_09d5392a(),
            },
            {
              heading: m.default_about_82b26a00(),
              href: `/${locale}/about`,
              text: m.default_why_ai_agent_readiness_matters_and_486d2eb6(),
            },
          ]}
        />
      </div>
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
