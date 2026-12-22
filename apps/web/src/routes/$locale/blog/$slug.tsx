import { m, type Locale } from "@isagentready/i18n";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { formatBlogTag } from "@isagentready/ui/features/blog-card";
import { italicBodyFontUrl } from "@isagentready/ui/fonts";
import { formatDayFirst } from "@isagentready/ui/format-date";
import { Link } from "@isagentready/ui/link";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { articleBody } from "../../../blog/article-parts.tsx";
import { PostBody, preloadPostBody } from "../../../blog/post-body.tsx";
import { getPost, relatedPosts, type Post } from "../../../blog/posts.ts";
import { ReadingProgress } from "../../../blog/reading-progress.tsx";
import { ScanPill } from "../../../pages/scan-field.tsx";
import { ArticlesSection, Breadcrumb, focusRing, pageColumn } from "../../../pages/sections.tsx";
import { shellSite, type PageContext } from "../../../shell/context.ts";
import { breadcrumbList, notFoundHead, pageHead, type JsonLdNode } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl, sites } from "../../../shell/site.ts";

/** The blog post page. JSON-LD uses the main site URL. */
const main = sites.isagentready;

const blogPostingJsonLd = (locale: string, post: Post): JsonLdNode => ({
  "@type": "BlogPosting",
  headline: post.title,
  description: post.description,
  inLanguage: locale,
  datePublished: post.publishedAt,
  author: { "@id": `${siteBaseUrl(main)}/#bart` },
  publisher: { "@id": `${siteBaseUrl(main)}/#organization` },
  mainEntityOfPage: { "@type": "WebPage", "@id": localeUrl(main, locale, `/blog/${post.slug}`) },
  keywords: post.tags.join(", "),
  ...(post.updatedAt === undefined ? {} : { dateModified: post.updatedAt }),
});

/** A date with a short month on a phone and the full month on a larger screen. */
const DateText = ({
  date,
  locale,
  sentence,
}: {
  readonly date: string;
  readonly locale: string;
  readonly sentence: (inputs: { readonly date: string }) => string;
}): ReactElement => (
  <>
    <span className="sm:hidden">{sentence({ date: formatDayFirst(date, locale, "short") })}</span>
    <span className="max-sm:hidden">{sentence({ date: formatDayFirst(date, locale) })}</span>
  </>
);

/** The dates and the reading time, as one sentence for each fact. */
const PostDates = ({
  post,
  locale,
}: {
  readonly post: Post;
  readonly locale: string;
}): ReactElement => (
  <p className="text-[13px] leading-5 text-muted sm:text-sm">
    <DateText date={post.publishedAt} locale={locale} sentence={m.web_published_date_35ec22de} />{" "}
    {post.updatedAt !== undefined && (
      <>
        <strong className="font-semibold text-base-content">
          <DateText date={post.updatedAt} locale={locale} sentence={m.web_updated_date_a70d9589} />
        </strong>{" "}
      </>
    )}
    {m.web_count_min_read_b16da403({ count: post.readingTime })}
  </p>
);

const PostTags = ({
  post,
  locale,
}: {
  readonly post: Post;
  readonly locale: string;
}): ReactElement => (
  <ul className="flex flex-wrap gap-1.5 pointer-coarse:gap-y-4 sm:gap-2">
    {post.tags.map((tag) => (
      <li key={tag}>
        <Link
          href={`/${locale}/blog?tag=${tag}`}
          className={`relative inline-flex rounded-full border border-(--field-border) px-2.5 py-1 text-xs leading-4 font-medium transition-colors duration-200 hover:bg-base-content/5 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2.5 pointer-coarse:after:inset-x-0 pointer-coarse:after:content-[''] sm:px-3 sm:py-[5px] sm:text-[13px] ${focusRing}`}
        >
          {formatBlogTag(tag, locale)}
        </Link>
      </li>
    ))}
  </ul>
);

/** The author with the copy button of the article link and the LinkedIn link. */
const AuthorRow = ({ canonicalUrl }: { readonly canonicalUrl: string }): ReactElement => (
  <div className="flex items-center gap-3 border-t border-border pt-5">
    <img
      src="/images/bart-waardenburg.jpeg"
      alt=""
      width="40"
      height="40"
      className="size-10 shrink-0 rounded-full object-cover"
    />
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <p className="text-sm leading-[18px] font-semibold">Bart Waardenburg</p>
      <p className="text-xs leading-4 text-muted">
        {m.default_ai_agent_readiness_expert_founder_032c8d31()}
      </p>
    </div>
    <div className="flex shrink-0 items-center gap-3">
      <CopyButton
        text={canonicalUrl}
        snippet="blog-link"
        label={m.web_copy_article_link_191148dc()}
        variant="ghost"
        size="lg"
        className="!size-11 !text-muted hover:!text-base-content [&_[data-copy-icon]]:ph-link [&_[data-copy-icon]]:inline-block [&_[data-copy-icon]]:size-6"
      />
      <a
        href="https://www.linkedin.com/in/bartwaardenburg"
        target="_blank"
        rel="noopener noreferrer"
        className={`inline-flex size-11 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:bg-base-content/8 hover:text-base-content ${focusRing}`}
        aria-label={m.default_bart_waardenburg_on_linkedin_c27d6165()}
      >
        <span className="ph-linkedin-logo size-5" aria-hidden="true" />
      </a>
    </div>
  </div>
);

/** The dark block with the scan form below an article. */
const ScanCallToAction = ({
  locale,
  slug,
}: {
  readonly locale: Locale;
  readonly slug: string;
}): ReactElement => (
  <section
    data-theme="dark"
    className="mt-12 flex flex-col gap-8 rounded-[24px] bg-ink p-6 text-base-content sm:mt-16 sm:p-12 lg:flex-row lg:items-center lg:justify-between lg:gap-12"
  >
    <div className="flex flex-col gap-3.5 lg:w-[560px]">
      <h2 className="font-display text-[32px] leading-9 font-extrabold tracking-[-0.02em] text-ink-content sm:text-[40px] sm:leading-[44px]">
        {m.default_scan_your_website_edfe2150()}
      </h2>
      <p className="text-base leading-[25px] text-muted">
        {m.web_measure_published_signals_and_get_recommendations_9ed10fc9()}
      </p>
    </div>
    <ScanPill
      locale={locale}
      origin={{ type: "blog", slug }}
      placeholder={m.default_enter_website_url_ef09c32b()}
      buttonText={m.web_scan_now_1d74dd36()}
      className="lg:w-[440px] lg:shrink-0"
    />
  </section>
);

export const BlogPostView = ({
  context,
  post,
  related,
}: {
  readonly context: PageContext;
  readonly post: Post;
  readonly related: ReadonlyArray<Post>;
}): ReactElement => {
  const { locale } = context;
  return (
    <>
      <ReadingProgress targetId="blog-article" />
      <article id="blog-article" className="mx-auto w-full max-w-[816px] px-5 sm:px-6">
        <header data-page-header="" className="flex flex-col gap-3.5 pt-8 sm:gap-5 sm:pt-14">
          <Breadcrumb
            locale={locale}
            trail={[{ label: m.default_blog_59fc08a3(), href: `/${locale}/blog` }]}
            current={post.title}
          />
          <h1 className="font-display text-[34px] leading-[37px] font-extrabold tracking-[-0.03em] sm:text-[52px] sm:leading-[56px]">
            {post.title}
          </h1>
          <PostDates post={post} locale={locale} />
          <PostTags post={post} locale={locale} />
          <AuthorRow canonicalUrl={localeUrl(main, locale, `/blog/${post.slug}`)} />
        </header>
        <div className={`mt-8 sm:mt-10 ${articleBody}`}>
          <PostBody
            locale={locale}
            slug={post.slug}
            checkpointCount={context.shell.methodology.checkpointCount}
          />
        </div>
      </article>
      <div className={`${pageColumn} pb-10`}>
        <ScanCallToAction locale={locale} slug={post.slug} />
        <ArticlesSection
          locale={locale}
          posts={related}
          title={m.default_related_articles_6be6a3e9()}
          subtitle={m.default_continue_reading_about_ai_agent_readiness_da6fc7f8()}
          className="mt-12 sm:mt-10"
        />
      </div>
      <PageFooter context={context} />
    </>
  );
};

const BlogPostPage = (): ReactElement | null => {
  const context = Route.useRouteContext();
  const data = Route.useLoaderData();
  if (!("post" in data)) {
    return null;
  }
  return <BlogPostView context={context} post={data.post} related={data.related} />;
};

export const Route = createFileRoute("/$locale/blog/$slug")({
  beforeLoad: ({ params }) => {
    const post = getPost(params.locale, params.slug);
    return {
      nav:
        post === undefined
          ? {}
          : {
              blogSlug: post.slug,
            },
    };
  },
  loader: async ({ params, context }) => {
    const site = shellSite(context.shell);
    if (site.key === "webmcpaudit") {
      return redirect({
        href: `${siteBaseUrl(main)}/${params.locale}/blog/${params.slug}`,
        statusCode: 302,
      });
    }
    const post = getPost(params.locale, params.slug);
    if (post === undefined) {
      return notFound();
    }
    await preloadPostBody(params.locale, params.slug);
    return { post, related: relatedPosts(post, 3) };
  },
  head: ({ match, loaderData }) => {
    if (loaderData === undefined || !("post" in loaderData)) {
      return notFoundHead(match);
    }
    const { post } = loaderData;
    const { locale } = match.context;
    return pageHead(match, {
      pageTitle: post.title,
      fontPreloads: post.usesItalic ? [italicBodyFontUrl] : [],
      seo: {
        title: post.title,
        description: post.description,
        url: localeUrl(main, locale, `/blog/${post.slug}`),
        ogType: "article",
        jsonLd: [
          breadcrumbList([
            [m.default_home_5f47dfe0(), localeUrl(main, locale, "/")],
            [m.default_blog_59fc08a3(), localeUrl(main, locale, "/blog")],
            [post.title, localeUrl(main, locale, `/blog/${post.slug}`)],
          ]),
          blogPostingJsonLd(locale, post),
        ],
      },
    });
  },
  component: BlogPostPage,
});
