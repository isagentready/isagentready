/**
 * Page sections that more than one page renders with the same markup.
 */
import { m } from "@isagentready/i18n";
import { Expandable } from "@isagentready/ui/atoms/expandable";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { BlogCard } from "@isagentready/ui/features/blog-card";
import type { ReactElement } from "react";
import type { Post } from "../blog/posts.ts";
import type { Faq } from "./about-faqs.ts";

/** Three blog cards and the link to the blog index, as the home and about pages show them. */
export const PostsSection = ({
  locale,
  posts,
  title,
  subtitle,
  className,
}: {
  readonly locale: string;
  readonly posts: ReadonlyArray<Post>;
  readonly title: string;
  readonly subtitle: string;
  readonly className: string;
}): ReactElement => (
  <section className={className}>
    <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
      <div className="max-w-2xl">
        <h2 className="font-display text-3xl font-extrabold leading-[105%] tracking-[-0.02em] text-base-content sm:text-[40px]">
          {title}
        </h2>
        <p className="mt-3 max-w-xl font-body text-[15px] leading-[155%] text-muted">{subtitle}</p>
      </div>
      <TextLink
        href={`/${locale}/blog`}
        variant="primary"
        trailingIcon="ph-arrow-right-bold"
        className="shrink-0"
      >
        {m.default_view_all_articles_7277c078()}
      </TextLink>
    </div>
    <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
      {posts.map((post) => (
        <BlogCard key={post.slug} editorial post={post} locale={locale} size="md" />
      ))}
    </div>
  </section>
);

/** The questions of an about page in one warm editorial card. The first question starts open. */
export const FaqList = ({ faqs }: { readonly faqs: ReadonlyArray<Faq> }): ReactElement => (
  <div className="content-reading rounded-[20px] border border-border bg-base-200">
    <div className="divide-y divide-border">
      {faqs.map((faq, index) => (
        <Expandable
          key={faq.question}
          id={`faq-${index}`}
          open={index === 0}
          className="px-5 py-4 sm:px-6 sm:py-5"
          trigger={
            <span className="font-display text-base font-bold leading-snug text-base-content">
              {faq.question}
            </span>
          }
        >
          <p className="mt-3 font-body text-sm leading-[165%] text-muted">{faq.answer}</p>
        </Expandable>
      ))}
    </div>
  </div>
);
