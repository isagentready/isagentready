import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { formatDayMonth } from "../lib/format-date.ts";
import { Link } from "../lib/link.tsx";
import { ArrowText } from "./blog-arrow.tsx";

export type BlogPost = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** The ISO date of the publication, for example `2026-03-15`. */
  readonly publishedAt: string;
  /** The ISO date of the last editorial update, when the post has one. */
  readonly updatedAt?: string | undefined;
  readonly readingTime: number;
  readonly tags: ReadonlyArray<string>;
  /** One measured result of the article. The featured card shows it. */
  readonly highlight?: BlogHighlight | undefined;
  /** The drawing of a post without a measured result. The default is a bar pattern. */
  readonly picture?: "robots" | undefined;
};

/** A count of a total, for example 139 of 435 scans, with a caption. */
export type BlogHighlight = {
  readonly value: number;
  readonly total: number;
  /** A short name of the count, for the small card. */
  readonly label: string;
  readonly caption: string;
};

export type BlogCardProps = {
  readonly post: BlogPost;
  readonly locale?: string | undefined;
  /** The card has one size. The lists of the blog use `features/blog-list`. */
  readonly size?: "md" | undefined;
  /** Each card has the editorial style. */
  readonly editorial?: boolean | undefined;
  readonly id?: string | undefined;
  readonly className?: string | undefined;
};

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

/** Makes the link of a title cover its preview. The preview has the class `relative`. */
export const coverLinkClass =
  "after:absolute after:inset-0 after:rounded-[inherit] after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus-ring";

const MetaRow = ({
  post,
  locale,
}: {
  readonly post: BlogPost;
  readonly locale: string;
}): ReactElement => {
  const day = formatDayMonth(post.updatedAt ?? post.publishedAt, locale);
  const date = post.updatedAt === undefined ? day : m.web_updated_date_3d6deddd({ date: day });
  const [firstTag = ""] = post.tags;
  return (
    <p className="mt-5 flex items-center gap-2 text-[13px] leading-[18px]">
      <span className="min-w-0 truncate font-semibold">{formatBlogTag(firstTag, locale)}</span>
      <span className="ml-auto shrink-0 text-muted">
        {`${date}, ${m.default_count_min_read_1dc719ff({ count: post.readingTime })}`}
      </span>
    </p>
  );
};

/** The measured result of the article, with a bar that shows the share of the total. */
const HighlightPicture = ({ highlight }: { readonly highlight: BlogHighlight }): ReactElement => (
  <div className="flex flex-col gap-2.5">
    <p className="text-[13px] leading-[18px] font-medium text-muted">{highlight.label}</p>
    <div className="flex items-end gap-3.5">
      <p className="font-display text-[64px] leading-[58px] font-extrabold tracking-[-0.04em] text-score-low-text">
        {highlight.value}
        <span className="pl-1 text-lg leading-5 font-bold tracking-normal text-muted">
          {`/${highlight.total}`}
        </span>
      </p>
      <span aria-hidden="true" className="mb-2 flex w-[104px] gap-0.5">
        <span
          className="h-2.5 rounded-[3px] bg-brand-coral"
          style={{ flexGrow: highlight.value }}
        />
        <span
          className="h-2.5 rounded-[3px] bg-muted"
          style={{ flexGrow: highlight.total - highlight.value }}
        />
      </span>
    </div>
  </div>
);

const bars = [
  "h-[22px] bg-[var(--field-border)]",
  "h-[34px] bg-[var(--field-border)]",
  "h-12 bg-primary",
  "h-[70px] bg-primary",
  "h-24 bg-primary",
  "h-[118px] bg-score-high",
];

/** A bar pattern for an article without a measured result. */
const BarPicture = (): ReactElement => (
  <div aria-hidden="true" className="flex items-end gap-2">
    {bars.map((bar) => (
      <span key={bar} className={cx("w-3.5 rounded-[3px]", bar)} />
    ))}
  </div>
);

const robotsLines = [
  ["User-agent:", "GPTBot", "text-[#7DE3C9]"],
  ["Disallow:", "/", "text-[#F58A7C]"],
  ["User-agent:", "ClaudeBot", "text-[#7DE3C9]"],
  ["Allow:", "/", "text-[#5EE0B4]"],
] as const;

/** A robots.txt drawing, for an article about the access of agents. */
const RobotsPicture = (): ReactElement => (
  <div
    aria-hidden="true"
    className="flex w-[220px] flex-col rounded-[14px] bg-[#14171E] px-3.5 py-3 font-mono text-xs leading-5 text-[#E8E9EC]"
  >
    {robotsLines.map(([name, value, tone]) => (
      <span key={`${name}${value}`}>
        <span className={tone}>{name}</span> {value}
      </span>
    ))}
  </div>
);

const Picture = ({ highlight, picture }: BlogPost): ReactElement => {
  if (highlight !== undefined) return <HighlightPicture highlight={highlight} />;
  return picture === "robots" ? <RobotsPicture /> : <BarPicture />;
};

/** A post preview with a picture area, a title and a description. The home page shows it. */
export const BlogCard = ({ post, locale = "en", id, className }: BlogCardProps): ReactElement => (
  <article id={id} className={cx("group relative flex min-w-0 flex-col rounded-[14px]", className)}>
    <div className="flex h-[168px] w-full shrink-0 items-end overflow-hidden rounded-[14px] bg-base-300 p-[18px]">
      <Picture {...post} />
    </div>
    <MetaRow post={post} locale={locale} />
    <h3 className="mt-3 font-body text-[21px] leading-[128%] font-bold tracking-[-0.01em] transition-colors duration-200 group-hover:text-primary">
      <Link href={`/${locale}/blog/${post.slug}`} className={coverLinkClass}>
        {post.title}
      </Link>
    </h3>
    <p className="mt-2 text-sm leading-[155%] text-muted">{post.description}</p>
    <span
      aria-hidden="true"
      className="mt-[18px] text-sm leading-[18px] font-semibold text-primary underline-offset-4 group-hover:underline"
    >
      <ArrowText label={m.web_read_article_6454af39()} />
    </span>
  </article>
);
