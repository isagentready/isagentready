/**
 * Page sections that more than one page renders with the same markup.
 */
import { m } from "@isagentready/i18n";
import { Expandable } from "@isagentready/ui/atoms/expandable";
import { TextLink } from "@isagentready/ui/atoms/text-link";
import { Card } from "@isagentready/ui/cards/card";
import { BlogCard } from "@isagentready/ui/features/blog-card";
import { SectionHeading } from "@isagentready/ui/features/section-heading";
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
    <SectionHeading size="sm" editorial subtitle={subtitle}>
      {title}
    </SectionHeading>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      {posts.map((post) => (
        <BlogCard key={post.slug} editorial post={post} locale={locale} size="md" />
      ))}
    </div>
    <div className="text-center mt-8">
      <TextLink href={`/${locale}/blog`} trailingIcon="ph-arrow-right-bold">
        {m.default_view_all_articles_7277c078()}
      </TextLink>
    </div>
  </section>
);

/** The questions of an about page in one card. The first question starts open. */
export const FaqList = ({ faqs }: { readonly faqs: ReadonlyArray<Faq> }): ReactElement => (
  <div className="content-reading">
    <Card variant="default" surface="default" size="none">
      <div className="divide-y divide-base-content/5">
        {faqs.map((faq, index) => (
          <Expandable
            key={faq.question}
            id={`faq-${index}`}
            open={index === 0}
            className="px-5 py-4"
            trigger={<span className="font-display font-semibold text-sm">{faq.question}</span>}
          >
            <p className="text-sm text-base-content/65 mt-3 leading-relaxed">{faq.answer}</p>
          </Expandable>
        ))}
      </div>
    </Card>
  </div>
);
