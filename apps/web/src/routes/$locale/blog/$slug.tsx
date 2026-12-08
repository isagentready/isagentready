import { m } from "@isagentready/i18n";
import { PageHeader } from "@isagentready/ui/core/header";
import { Badge } from "@isagentready/ui/atoms/badge";
import { CopyButton } from "@isagentready/ui/atoms/copy-button";
import { Prose } from "@isagentready/ui/atoms/prose";
import { NavCard } from "@isagentready/ui/cards/nav-card";
import { BlogCard, formatBlogTag } from "@isagentready/ui/features/blog-card";
import { CtaCard } from "@isagentready/ui/features/cta-card";
import { ScanForm } from "@isagentready/ui/features/scan-form";
import { SectionHeading } from "@isagentready/ui/features/section-heading";
import { Link } from "@isagentready/ui/link";
import { formatDate } from "@isagentready/ui/format-date";
import { italicBodyFontUrl } from "@isagentready/ui/fonts";
import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { PostBody, preloadPostBody } from "../../../blog/post-body.tsx";
import { getPost, relatedPosts, type Post } from "../../../blog/posts.ts";
import { ReadingProgress } from "../../../blog/reading-progress.tsx";
import { shellSite, type PageContext } from "../../../shell/context.ts";
import { breadcrumbList, notFoundHead, pageHead, type JsonLdNode } from "../../../shell/head.ts";
import { PageFooter } from "../../../shell/page-layout.tsx";
import { localeUrl, siteBaseUrl, sites } from "../../../shell/site.ts";

/** The blog post page. JSON-LD uses the main site URL. */
const main = sites.isagentready;

const postActionCopy = {
  en: { copyLink: "Copy article link" },
  nl: { copyLink: "Kopieer artikellink" },
} as const;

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

const Check = ({ children }: { readonly children: string }): ReactElement => (
  <li className="flex items-center gap-3 text-sm">
    <span className="ph-check-circle-fill size-5 text-primary shrink-0" />
    <span>{children}</span>
  </li>
);

/** The dates and the reading time of the post header. */
const PostDates = ({
  post,
  locale,
}: {
  readonly post: Post;
  readonly locale: string;
}): ReactElement => (
  <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-base-content/65">
    <time dateTime={post.publishedAt}>
      {post.updatedAt !== undefined && <span>{m.default_published_9837e283()}</span>}
      {` ${formatDate(post.publishedAt, locale)}`}
    </time>
    <UpdatedDate updatedAt={post.updatedAt} locale={locale} />
    <span>{"\u2022"}</span>
    <span>{m.default_count_min_read_1dc719ff({ count: post.readingTime })}</span>
  </div>
);

const UpdatedDate = ({
  updatedAt,
  locale,
}: {
  readonly updatedAt: string | undefined;
  readonly locale: string;
}): ReactElement | null =>
  updatedAt === undefined ? null : (
    <>
      <span>{"\u2022"}</span>
      <time dateTime={updatedAt}>
        {`${m.default_updated_5b5f8d22()} ${formatDate(updatedAt, locale)}`}
      </time>
    </>
  );

/** The posts with shared tags. Without related posts, the section is absent. */
const RelatedPosts = ({
  locale,
  posts,
}: {
  readonly locale: string;
  readonly posts: ReadonlyArray<Post>;
}): ReactElement | null =>
  posts.length === 0 ? null : (
    <div className="bg-base-content/[0.03]">
      <section className="content-product px-4 sm:px-6 py-16">
        <SectionHeading
          size="sm"
          editorial
          subtitle={m.default_continue_reading_about_ai_agent_readiness_da6fc7f8()}
        >
          {m.default_related_articles_6be6a3e9()}
        </SectionHeading>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {posts.map((other) => (
            <BlogCard key={other.slug} editorial post={other} locale={locale} size="md" />
          ))}
        </div>
      </section>
    </div>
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
  const { methodology } = context.shell;
  const canonicalUrl = localeUrl(main, locale, `/blog/${post.slug}`);
  return (
    <>
      <ReadingProgress targetId="blog-article" />
      <article id="blog-article" className="content-reading px-4 sm:px-6 pb-8 sm:pb-12">
        <PageHeader
          offset="breadcrumb"
          className="mb-10"
          meta={
            <>
              <PostDates post={post} locale={locale} />
              <div className="mt-3 flex flex-wrap gap-2">
                {post.tags.map((tag) => (
                  <Link
                    key={tag}
                    href={`/${locale}/blog?tag=${tag}`}
                    className="rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <Badge variant="outline" className="normal-case tracking-normal">
                      {formatBlogTag(tag, locale)}
                    </Badge>
                  </Link>
                ))}
              </div>
              <div className="mt-6 flex items-center gap-3 border-t border-base-content/8 pt-5">
                <img
                  src="/images/bart-waardenburg.jpeg"
                  alt="Bart Waardenburg"
                  className="size-10 rounded-full object-cover shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-tight">Bart Waardenburg</p>
                  <p className="text-xs text-base-content/65 leading-tight">
                    {m.default_ai_agent_readiness_expert_founder_032c8d31()}
                  </p>
                </div>
                <div className="ml-auto flex items-center gap-1 shrink-0">
                  <CopyButton
                    text={canonicalUrl}
                    snippet="blog-link"
                    label={postActionCopy[locale].copyLink}
                    variant="ghost"
                    size="md"
                  />
                  <a
                    href="https://www.linkedin.com/in/bartwaardenburg"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center size-11 rounded-full text-base-content/65 hover:bg-base-content/[0.08] hover:text-base-content transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                    aria-label={m.default_bart_waardenburg_on_linkedin_c27d6165()}
                  >
                    <span className="ph-linkedin-logo size-5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </>
          }
        >
          {post.title}
        </PageHeader>
        <Prose>
          <PostBody
            locale={locale}
            slug={post.slug}
            checkpointCount={methodology.checkpointCount}
          />
        </Prose>
      </article>

      <section className="content-product px-4 sm:px-6 py-16">
        <CtaCard
          editorial
          badgeIcon="ph-scan-bold"
          badgeText={m.default_ready_to_check_ca3e63cc()}
          title={m.default_scan_your_website_edfe2150()}
          description={m.web_measure_published_signals_and_get_recommendations_9ed10fc9()}
          headingLevel="h2"
          features={
            <ul className="space-y-3">
              <Check>{m.default_stable_core_score_and_grade_when_4a83dd02()}</Check>
              <Check>
                {m.default_categories_categories_checkpoints_checkpoints_607daa43({
                  categories: methodology.categoryCount,
                  checkpoints: methodology.checkpointCount,
                })}
              </Check>
              <Check>{m.default_code_examples_for_every_recommendation_6065f65c()}</Check>
            </ul>
          }
          action={
            <ScanForm
              size="md"
              action={`/${locale}/scan`}
              method="post"
              name="scan[url]"
              placeholder={m.default_enter_website_url_ef09c32b()}
              buttonText={m.web_scan_now_1d74dd36()}
              className="!flex-col"
            />
          }
        />
      </section>

      <RelatedPosts locale={locale} posts={related} />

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
            label={m.default_see_how_others_score_15b58495()}
            heading={m.default_rankings_5b47265c()}
            href={`/${locale}/rankings`}
          >
            {m.default_browse_ai_readiness_scores_for_scanned_80909883()}
          </NavCard>
          <NavCard
            editorial
            label={m.default_head_to_head_47f038dc()}
            heading={m.default_compare_d78c5032()}
            href={`/${locale}/compare`}
          >
            {m.web_compare_two_websites_side_by_side_4f8effea()}
          </NavCard>
          <NavCard
            editorial
            label={m.default_how_we_measure_fe155ea1()}
            heading={m.default_about_82b26a00()}
            href={`/${locale}/about`}
          >
            {m.web_learn_about_our_4_category_scoring_3c394c89()}
          </NavCard>
        </div>
      </section>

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
              breadcrumb: {
                parent: m.default_blog_59fc08a3(),
                parentPath: "/blog",
                label: post.title,
                icon: "ph-article-duotone",
              },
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
