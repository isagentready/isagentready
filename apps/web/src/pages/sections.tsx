/**
 * The sections and the type styles that the blog, about, contact and privacy pages share.
 */
import { m } from "@isagentready/i18n";
import { Expandable } from "@isagentready/ui/atoms/expandable";
import { ArrowText } from "@isagentready/ui/features/blog-arrow";
import { ArticleCard } from "@isagentready/ui/features/blog-list";
import { Link } from "@isagentready/ui/link";
import type { ReactElement, ReactNode } from "react";
import type { Post } from "../blog/posts.ts";
import type { Faq } from "./about-faqs.ts";

/** The content column of a page. The gutter is inside the column. */
export const pageColumn = "content-product px-5 sm:px-6";

/** The space between two sections of a page. */
export const sectionGap = "mt-12 sm:mt-10";

export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/** A text link with a 44 px target on a touch screen. The line box keeps the height of the text. */
export const inlineLink = `relative rounded-sm font-semibold text-primary underline-offset-4 hover:underline pointer-coarse:after:absolute pointer-coarse:after:-inset-y-3 pointer-coarse:after:inset-x-0 pointer-coarse:after:content-[''] ${focusRing}`;

export const pageTitle =
  "font-display text-[40px] leading-[42px] font-extrabold tracking-[-0.03em] sm:text-[52px] sm:leading-[54px] lg:text-[64px] lg:leading-[64px]";

export const pageLead = "text-base leading-[26px] text-muted sm:text-lg sm:leading-7";

/** The title of a large section, for example "The shift". */
export const sectionTitle =
  "font-display text-[30px] leading-[34px] font-extrabold tracking-[-0.025em] sm:text-[40px] sm:leading-[44px]";

export const sectionText = "text-base leading-[26px] text-muted";

/** A section with a strong rule above it. */
export const ruledSection = "border-t border-base-content pt-10 sm:pt-12";

export const panel = "rounded-[20px] border border-border bg-base-200";

type Crumb = { readonly label: string; readonly href: string };

/** The path to the page. The home page comes first, and the last item is the page itself. */
export const Breadcrumb = ({
  locale,
  trail = [],
  current,
}: {
  readonly locale: string;
  readonly trail?: ReadonlyArray<Crumb> | undefined;
  readonly current: string;
}): ReactElement => (
  <nav aria-label={m.web_breadcrumb_82f00006()} className="min-w-0 text-sm leading-5 text-muted">
    <ol className="flex min-w-0 items-center gap-1">
      {[{ label: m.default_home_5f47dfe0(), href: `/${locale}/` }, ...trail].map((crumb) => (
        <li key={crumb.href} className="flex shrink-0 gap-1">
          <Link
            href={crumb.href}
            className={`relative rounded-sm hover:text-base-content pointer-coarse:after:absolute pointer-coarse:after:-inset-3 pointer-coarse:after:content-[''] ${focusRing}`}
          >
            {crumb.label}
          </Link>
          <span aria-hidden="true">/</span>
        </li>
      ))}
      <li aria-current="page" className="min-w-0 truncate text-base-content">
        {current}
      </li>
    </ol>
  </nav>
);

/** The heading of a card row, with a subtitle and an optional link at the end. */
export const RowHeading = ({
  title,
  subtitle,
  children,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly children?: ReactNode;
}): ReactElement => (
  <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div className="flex flex-col gap-1.5">
      <h2 className="font-display text-[28px] leading-[34px] font-extrabold tracking-[-0.02em] sm:text-[32px] sm:leading-[38px]">
        {title}
      </h2>
      <p className="text-base leading-6 text-muted">{subtitle}</p>
    </div>
    {children}
  </div>
);

const cardRow = "mt-6 grid grid-cols-1 gap-4 md:grid-cols-3 lg:gap-6";

/** Up to three posts with a heading, for example the related articles. */
export const ArticlesSection = ({
  locale,
  posts,
  title,
  subtitle,
  className,
  children,
}: {
  readonly locale: string;
  readonly posts: ReadonlyArray<Post>;
  readonly title: string;
  readonly subtitle: string;
  readonly className: string;
  readonly children?: ReactNode;
}): ReactElement | null =>
  posts.length === 0 ? null : (
    <section className={className}>
      <RowHeading title={title} subtitle={subtitle}>
        {children}
      </RowHeading>
      <div className={cardRow}>
        {posts.map((post) => (
          <ArticleCard key={post.slug} post={post} locale={locale} />
        ))}
      </div>
    </section>
  );

type ExploreLink = {
  readonly heading: string;
  readonly href: string;
  readonly text?: string | undefined;
};

/** The last section of a page: the links to the next pages. */
export const ExploreSection = ({
  subtitle,
  links,
}: {
  readonly subtitle: string;
  readonly links: ReadonlyArray<ExploreLink>;
}): ReactElement => (
  <section className={`${sectionGap} pt-8 sm:pt-12`}>
    <RowHeading title={m.default_explore_more_f8edd273()} subtitle={subtitle} />
    <div
      className={links.length === 2 ? cardRow.replace("md:grid-cols-3", "md:grid-cols-2") : cardRow}
    >
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={`group flex flex-col gap-2.5 p-6 transition-colors duration-200 hover:border-base-content/25 ${panel} ${focusRing}`}
        >
          <h3 className="font-display text-[22px] leading-7 font-bold group-hover:text-primary">
            <ArrowText label={link.heading} />
          </h3>
          {link.text !== undefined && (
            <p className="text-sm leading-[21px] text-muted">{link.text}</p>
          )}
        </Link>
      ))}
    </div>
  </section>
);

/**
 * The questions of an about page next to their heading. One question starts open. The open row
 * has the card surface, also after a visitor opens another row.
 */
export const FaqSection = ({
  title,
  subtitle,
  faqs,
  openIndex,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly faqs: ReadonlyArray<Faq>;
  readonly openIndex: number;
}): ReactElement => (
  <section
    className={`${sectionGap} ${ruledSection} grid grid-cols-1 gap-8 lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-16`}
  >
    <div className="flex flex-col gap-4">
      <h2 className={sectionTitle}>{title}</h2>
      <p className={sectionText}>{subtitle}</p>
    </div>
    <div className="border-t border-border">
      {faqs.map((faq, index) => (
        <Expandable
          key={faq.question}
          id={`faq-${index}`}
          open={index === openIndex}
          className="border-b border-border transition-colors duration-200 has-[[aria-expanded=true]]:rounded-[16px] has-[[aria-expanded=true]]:bg-base-200 has-[[aria-expanded=true]]:px-5 [&>button]:rounded-[12px] [&>button]:py-[18px] [&>button]:focus-visible:outline-2 [&>button]:focus-visible:outline-focus-ring [&>button>span]:mx-0.5 [&>button>span]:size-4 [&>button>span]:text-muted [&>button[aria-expanded=true]>span]:text-primary [&>button>span]:opacity-100"
          trigger={
            <span className="block font-display text-lg leading-6 font-bold">{faq.question}</span>
          }
        >
          <p className="-mt-1.5 pb-[18px] text-[15px] leading-6 sm:pr-9">{faq.answer}</p>
        </Expandable>
      ))}
    </div>
  </section>
);
