/**
 * The post previews of the blog index, the tag filter, the later pages and the article sections.
 * Each preview is one link: the link of the title covers the preview.
 */
import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { formatDayFirst } from "../lib/format-date.ts";
import { Link } from "../lib/link.tsx";
import { ArrowText } from "./blog-arrow.tsx";
import { coverLinkClass, formatBlogTag, type BlogHighlight, type BlogPost } from "./blog-card.tsx";

type PreviewProps = { readonly post: BlogPost; readonly locale: string };

const metaClass = "font-mono text-[11px] leading-[14px] text-muted";

const previewClass = "group relative transition-colors duration-200";

/** The light card. The border color shows the hover state. */
const cardClass = cx(
  previewClass,
  "flex flex-col rounded-[20px] border border-border bg-base-200 hover:border-base-content/25",
);

/** The date of the last change. An updated post shows "Updated". */
const PostDate = ({ post, locale }: PreviewProps): ReactElement => {
  const date = formatDayFirst(post.updatedAt ?? post.publishedAt, locale, "short");
  return (
    <time dateTime={post.updatedAt ?? post.publishedAt}>
      {post.updatedAt === undefined ? date : m.web_updated_date_3d6deddd({ date })}
    </time>
  );
};

/** The date and the reading time as one text, for example "9 Jun 2026, 9 min read". */
const PostMeta = ({
  post,
  locale,
  short = false,
  className = metaClass,
}: PreviewProps & {
  readonly short?: boolean | undefined;
  readonly className?: string | undefined;
}): ReactElement => {
  const date = formatDayFirst(post.updatedAt ?? post.publishedAt, locale, "short");
  const label = post.updatedAt === undefined ? date : m.web_updated_date_3d6deddd({ date });
  const time = short
    ? m.web_count_min_bd1b17c9({ count: post.readingTime })
    : m.default_count_min_read_1dc719ff({ count: post.readingTime });
  return <p className={className}>{`${label}, ${time}`}</p>;
};

const TitleLink = ({ post, locale }: PreviewProps): ReactElement => (
  <Link href={`/${locale}/blog/${post.slug}`} className={coverLinkClass}>
    {post.title}
  </Link>
);

/** The link text of a card. The title is the link, so assistive technology skips this text. */
const ReadArticle = ({ className }: { readonly className: string }): ReactElement => (
  <span
    aria-hidden="true"
    className={cx("font-semibold text-primary group-hover:underline underline-offset-4", className)}
  >
    <ArrowText label={m.web_read_article_6454af39()} />
  </span>
);

const Highlight = ({ highlight }: { readonly highlight: BlogHighlight }): ReactElement => (
  <div className="flex min-w-0 flex-1 flex-wrap items-end gap-x-5 gap-y-3">
    <p className="font-display text-[56px] leading-[52px] font-extrabold tracking-[-0.03em] text-brand-coral">
      {highlight.value}
      <span className="text-2xl leading-[1.4] font-bold text-muted">{` / ${highlight.total}`}</span>
    </p>
    <p className="max-w-[260px] text-sm leading-5 text-muted">{highlight.caption}</p>
  </div>
);

/** The first post of the blog index: a dark card with the measured result of the article. */
export const BlogFeature = ({ post, locale }: PreviewProps): ReactElement => (
  <article
    id={`blog-${post.slug}`}
    data-theme="dark"
    className={cx(
      previewClass,
      "flex flex-col justify-between gap-8 rounded-[20px] bg-ink p-6 text-base-content sm:gap-10 sm:p-10",
    )}
  >
    <PostMeta post={post} locale={locale} />
    <div className="flex flex-col gap-4">
      <h2 className="font-display text-[30px] leading-[34px] font-extrabold tracking-[-0.025em] text-ink-content sm:text-[44px] sm:leading-[48px]">
        <TitleLink post={post} locale={locale} />
      </h2>
      <p className="text-base leading-[26px] text-muted sm:text-[17px] sm:leading-[27px]">
        {post.description}
      </p>
    </div>
    <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-5 border-t border-border pt-6">
      {post.highlight !== undefined && <Highlight highlight={post.highlight} />}
      <ReadArticle className="text-[15px] leading-5" />
    </div>
  </article>
);

/** The first post of a tag: a narrow dark card without the description. */
export const BlogTagFeature = ({ post, locale }: PreviewProps): ReactElement => (
  <article
    id={`blog-${post.slug}`}
    data-theme="dark"
    className={cx(
      previewClass,
      "flex flex-col justify-between gap-3.5 rounded-[16px] bg-ink p-6 text-base-content sm:p-7",
    )}
  >
    <PostMeta post={post} locale={locale} />
    <h2 className="font-display text-2xl leading-7 font-extrabold tracking-[-0.02em] text-ink-content sm:text-[28px] sm:leading-8">
      <TitleLink post={post} locale={locale} />
    </h2>
    <ReadArticle className="text-[15px] leading-5" />
  </article>
);

/** The second and the third post of the blog index. */
export const BlogSideCard = ({ post, locale }: PreviewProps): ReactElement => (
  <article id={`blog-${post.slug}`} className={cx(cardClass, "flex-1 gap-3 p-6 sm:p-7")}>
    <PostMeta post={post} locale={locale} />
    <h3 className="font-display text-xl leading-[26px] font-bold tracking-[-0.01em] sm:text-2xl sm:leading-[30px]">
      <TitleLink post={post} locale={locale} />
    </h3>
    <ul className="flex flex-wrap gap-1.5">
      {post.tags.slice(0, 2).map((tag) => (
        <li
          key={tag}
          className="rounded-full border border-(--field-border) px-2.5 py-1 text-xs leading-4 font-medium"
        >
          {formatBlogTag(tag, locale)}
        </li>
      ))}
    </ul>
  </article>
);

/** The later posts of the blog index, as rows with the topics and the reading time. */
export const BlogRows = ({
  posts,
  locale,
}: {
  readonly posts: ReadonlyArray<BlogPost>;
  readonly locale: string;
}): ReactElement => (
  <ul className="border-t border-border">
    {posts.map((post) => (
      <li
        key={post.slug}
        id={`blog-${post.slug}`}
        className={cx(
          previewClass,
          "grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 border-b border-border py-5 hover:bg-base-content/[0.03] lg:grid-cols-[168px_1fr_280px_64px] lg:items-center lg:gap-x-8 lg:py-[22px]",
        )}
      >
        <p className={metaClass}>
          <PostDate post={post} locale={locale} />
        </p>
        <h3 className="font-display text-lg leading-6 font-bold max-lg:order-last max-lg:col-span-2 lg:text-xl lg:leading-[26px]">
          <TitleLink post={post} locale={locale} />
        </h3>
        <p className="hidden text-[13px] leading-[18px] text-muted lg:block">
          {post.tags.map((tag) => formatBlogTag(tag, locale)).join(", ")}
        </p>
        <p className={cx(metaClass, "text-right")}>
          {m.web_count_min_bd1b17c9({ count: post.readingTime })}
        </p>
      </li>
    ))}
  </ul>
);

/** The later posts of a tag, as compact rows. */
export const BlogTagRows = ({
  posts,
  locale,
}: {
  readonly posts: ReadonlyArray<BlogPost>;
  readonly locale: string;
}): ReactElement => (
  <ul className="min-w-0 flex-1 border-t border-border">
    {posts.map((post) => (
      <li
        key={post.slug}
        id={`blog-${post.slug}`}
        className={cx(
          previewClass,
          "flex flex-col gap-1 border-b border-border py-[11px] hover:bg-base-content/[0.03] sm:flex-row sm:items-center sm:gap-6",
        )}
      >
        <p className={cx(metaClass, "sm:w-[150px] sm:shrink-0")}>
          <PostDate post={post} locale={locale} />
        </p>
        <h3 className="min-w-0 flex-1 font-display text-base leading-[22px] font-bold">
          <TitleLink post={post} locale={locale} />
        </h3>
      </li>
    ))}
  </ul>
);

/** A post on a later page of the blog index. The cards of one page are equal. */
export const BlogTile = ({ post, locale }: PreviewProps): ReactElement => (
  <article
    id={`blog-${post.slug}`}
    className={cx(cardClass, "gap-2.5 sm:min-h-[168px] rounded-[16px] p-5")}
  >
    <PostMeta
      post={post}
      locale={locale}
      short
      className="font-mono text-[10px] leading-[14px] text-muted"
    />
    <h2 className="font-display text-[17px] leading-[23px] font-bold">
      <TitleLink post={post} locale={locale} />
    </h2>
  </article>
);

/** A post in a row of related or recent articles. */
export const ArticleCard = ({ post, locale }: PreviewProps): ReactElement => (
  <article className={cx(cardClass, "gap-3 p-6")}>
    <PostMeta post={post} locale={locale} />
    <h3 className="font-display text-xl leading-[26px] font-bold">
      <TitleLink post={post} locale={locale} />
    </h3>
    <ReadArticle className="mt-auto text-sm leading-5" />
  </article>
);
