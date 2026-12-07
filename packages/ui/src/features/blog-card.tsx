import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { ArrowLink } from "../atoms/arrow-link.tsx";
import { Badge } from "../atoms/badge.tsx";
import { Card } from "../cards/card.tsx";
import { cx } from "../lib/cx.ts";
import { formatDate } from "../lib/format-date.ts";
import type { CardVariant } from "../lib/helpers.tsx";

export type BlogPost = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** The ISO date of the publication, for example `2026-03-15`. */
  readonly publishedAt: string;
  readonly readingTime: number;
  readonly tags: ReadonlyArray<string>;
};

export type BlogCardProps = {
  readonly post: BlogPost;
  readonly locale?: string | undefined;
  /** `lg` is featured, `md` is standard, `sm` is compact. */
  readonly size?: "lg" | "md" | "sm" | undefined;
  /** The legacy card accent. The editorial card ignores it. */
  readonly accent?: CardVariant | undefined;
  readonly editorial?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
};

const Meta = ({
  post,
  locale,
  muted,
}: {
  readonly post: BlogPost;
  readonly locale: string;
  readonly muted: boolean;
}): ReactElement => (
  <div
    className={cx(
      "flex items-center gap-2 text-xs",
      muted ? "text-base-content/65 mb-1.5" : "text-current/80",
    )}
  >
    <time dateTime={post.publishedAt}>{formatDate(post.publishedAt, locale, "short")}</time>
    <span>•</span>
    <span>{m.default_reading_time_min_read_861a9966({ reading_time: post.readingTime })}</span>
  </div>
);

const tagLabels: Readonly<Record<"en" | "nl", Readonly<Record<string, string>>>> = {
  en: {
    accessibility: "Accessibility",
    "agent-protocols": "Agent protocols",
    "ai-agents": "AI agents",
    chatgpt: "ChatGPT",
    claude: "Claude",
    "getting-started": "Getting started",
    google: "Google",
    seo: "SEO",
    "web-standards": "Web standards",
    webmcp: "WebMCP",
  },
  nl: {
    accessibility: "Toegankelijkheid",
    "agent-protocols": "Agentprotocollen",
    "ai-agents": "AI-agents",
    chatgpt: "ChatGPT",
    claude: "Claude",
    "getting-started": "Aan de slag",
    google: "Google",
    seo: "SEO",
    "web-standards": "Webstandaarden",
    webmcp: "WebMCP",
  },
};

/** Maps a blog tag slug to a readable label in English or Dutch. */
export const formatBlogTag = (tag: string, locale = "en"): string => {
  const table = locale === "nl" ? tagLabels.nl : tagLabels.en;
  const known = table[tag];
  if (known !== undefined) {
    return known;
  }
  const spaced = tag.replaceAll("-", " ");
  return spaced.length === 0 ? "" : `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
};

const Tags = ({
  tags,
  locale,
}: {
  readonly tags: ReadonlyArray<string>;
  readonly locale: string;
}): ReactElement => (
  <>
    {tags.map((tag) => (
      <Badge key={tag} variant="outline" className="normal-case tracking-normal">
        {formatBlogTag(tag, locale)}
      </Badge>
    ))}
  </>
);

const Compact = ({
  post,
  locale,
  editorial,
  id,
  className,
}: {
  readonly post: BlogPost;
  readonly locale: string;
  readonly editorial: boolean;
  readonly id: string | undefined;
  readonly className: string | undefined;
}): ReactElement => (
  <Card
    id={id}
    variant="default"
    surface={editorial ? "default" : null}
    size="md"
    href={`/${locale}/blog/${post.slug}`}
    linkLabel={post.title}
    arrow={false}
    className={className}
  >
    <div className="flex items-center gap-4">
      <div className="flex-1 min-w-0">
        <Meta post={post} locale={locale} muted />
        <h3 className="text-lg font-semibold leading-snug group-hover:text-primary transition-colors duration-200 break-words hyphens-auto">
          {post.title}
        </h3>
        <p className="text-sm text-base-content/65 line-clamp-1 mt-1">{post.description}</p>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        <div className="hidden sm:flex flex-wrap gap-1.5">
          <Tags tags={post.tags} locale={locale} />
        </div>
        <ArrowLink className="card-icon-animate group-hover:scale-110" />
      </div>
    </div>
  </Card>
);

/** The classes and the surface of the large and the medium card. */
const layouts = {
  lg: {
    heading: "h2",
    headingClass:
      "text-3xl sm:text-4xl lg:text-5xl leading-[1.1] mb-4 group-hover:translate-x-1 transition-transform duration-300 ease-out break-words hyphens-auto",
    header: "mb-6",
    card: undefined,
    description: "text-sm sm:text-base text-current/80 max-w-2xl mb-6 leading-relaxed",
    tags: "flex flex-wrap gap-2",
    editorialSurface: "elevated",
  },
  md: {
    heading: "h3",
    headingClass:
      "text-xl sm:text-2xl leading-tight mb-3 group-hover:translate-x-0.5 transition-transform duration-300 ease-out break-words hyphens-auto",
    header: "mb-4",
    card: "flex flex-col",
    description: "text-sm text-current/80 line-clamp-2 mb-4",
    tags: "flex flex-wrap gap-1.5 mt-auto",
    editorialSurface: "default",
  },
} as const;

const Featured = ({
  post,
  locale,
  size,
  accent,
  editorial,
  id,
  className,
}: {
  readonly post: BlogPost;
  readonly locale: string;
  readonly size: "lg" | "md";
  readonly accent: CardVariant;
  readonly editorial: boolean;
  readonly id: string | undefined;
  readonly className: string | undefined;
}): ReactElement => {
  const layout = layouts[size];
  const Heading = layout.heading;
  return (
    <Card
      id={id}
      variant={editorial ? "default" : accent}
      surface={editorial ? layout.editorialSurface : null}
      size={size}
      href={`/${locale}/blog/${post.slug}`}
      linkLabel={post.title}
      arrow={false}
      className={cx(layout.card, className)}
    >
      <div className={cx("flex items-center justify-between gap-3", layout.header)}>
        <Meta post={post} locale={locale} muted={false} />
        <ArrowLink className="card-icon-animate group-hover:scale-110" />
      </div>
      <Heading
        className={cx(editorial ? "text-editorial-heading" : "text-display", layout.headingClass)}
      >
        {post.title}
      </Heading>
      <p className={layout.description}>{post.description}</p>
      <div className={layout.tags}>
        <Tags tags={post.tags} locale={locale} />
      </div>
    </Card>
  );
};

/** A blog post card in three sizes. */
export const BlogCard = ({
  post,
  locale = "en",
  size = "md",
  accent = "default",
  editorial = false,
  id,
  className,
}: BlogCardProps): ReactElement =>
  size === "sm" ? (
    <Compact post={post} locale={locale} editorial={editorial} id={id} className={className} />
  ) : (
    <Featured
      post={post}
      locale={locale}
      size={size}
      accent={accent}
      editorial={editorial}
      id={id}
      className={className}
    />
  );
