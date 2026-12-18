import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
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
  /** The legacy card accent. The warm editorial card ignores it. */
  readonly accent?: CardVariant | undefined;
  /** Kept for callers of the legacy card. Every size uses the editorial preview. */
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

const readLabels: Readonly<Record<"en" | "nl", string>> = {
  en: "Read article",
  nl: "Lees artikel",
};

const readLabel = (locale: string): string => (locale === "nl" ? readLabels.nl : readLabels.en);

const tagIcons: Readonly<Record<string, string>> = {
  accessibility: "ph-wheelchair-bold",
  "agent-protocols": "ph-plugs-connected-bold",
  "ai-agents": "ph-robot-bold",
  chatgpt: "ph-chat-circle-dots-bold",
  claude: "ph-sparkle-bold",
  "getting-started": "ph-rocket-launch-bold",
  google: "ph-magnifying-glass-bold",
  seo: "ph-chart-line-up-bold",
  "web-standards": "ph-browsers-bold",
  webmcp: "ph-plug-bold",
};

const tagIcon = (tag: string | undefined): string => {
  const icon = tag === undefined ? undefined : tagIcons[tag];
  return icon ?? "ph-article-bold";
};

const MetaRow = ({
  post,
  locale,
}: {
  readonly post: BlogPost;
  readonly locale: string;
}): ReactElement => {
  const firstTag = post.tags[0];
  const category = firstTag === undefined ? undefined : formatBlogTag(firstTag, locale);
  return (
    <div className="flex items-center justify-between gap-3 font-body text-[13px] leading-[18px]">
      <span className="min-w-0 truncate font-semibold text-base-content">{category ?? ""}</span>
      <span className="flex shrink-0 items-center gap-2 text-muted">
        <time dateTime={post.publishedAt}>{formatDate(post.publishedAt, locale, "short")}</time>
        <span>{m.default_reading_time_min_read_861a9966({ reading_time: post.readingTime })}</span>
      </span>
    </div>
  );
};

type ThumbnailVariant = "compact" | "standard" | "feature";

const thumbnailClasses: Readonly<Record<ThumbnailVariant, string>> = {
  compact: "size-24 p-3",
  standard: "h-[168px] w-full p-[18px]",
  feature: "h-56 w-full p-[18px] md:h-auto md:min-h-[260px] md:w-[44%]",
};

const Thumbnail = ({
  post,
  variant,
}: {
  readonly post: BlogPost;
  readonly variant: ThumbnailVariant;
}): ReactElement => {
  const compact = variant === "compact";
  return (
    <div
      aria-hidden="true"
      className={cx(
        "relative flex shrink-0 items-end overflow-hidden rounded-[16px] bg-base-300/60",
        thumbnailClasses[variant],
      )}
    >
      <span
        className={cx("absolute right-4 top-4 text-base-content/15", compact ? "size-6" : "size-8")}
      >
        <span className={cx("block size-full", tagIcon(post.tags[0]))} />
      </span>
      <div className={cx("relative flex items-end gap-1.5", compact && "gap-1")}>
        <span className={cx("w-2.5 rounded-[3px] bg-base-content/15", compact ? "h-6" : "h-12")} />
        <span className={cx("w-2.5 rounded-[3px] bg-base-content/15", compact ? "h-9" : "h-16")} />
        <span className={cx("w-2.5 rounded-[3px] bg-base-content/20", compact ? "h-5" : "h-10")} />
        <span className={cx("w-2.5 rounded-[3px] bg-base-content/20", compact ? "h-8" : "h-14")} />
        <span className={cx("w-2.5 rounded-[3px] bg-primary/80", compact ? "h-10" : "h-20")} />
      </div>
    </div>
  );
};

const EditorialCard = ({
  post,
  locale,
  size,
  id,
  className,
}: {
  readonly post: BlogPost;
  readonly locale: string;
  readonly size: "lg" | "md" | "sm";
  readonly id: string | undefined;
  readonly className: string | undefined;
}): ReactElement => {
  const Heading = size === "lg" ? "h2" : "h3";
  const thumbnail: ThumbnailVariant =
    size === "sm" ? "compact" : size === "lg" ? "feature" : "standard";
  return (
    <Card
      id={id}
      variant="default"
      surface="default"
      size="none"
      href={`/${locale}/blog/${post.slug}`}
      linkLabel={post.title}
      arrow={false}
      className={cx(
        "flex h-full rounded-[20px] p-4 sm:p-5",
        size === "lg"
          ? "flex-col gap-5 sm:p-6 md:flex-row md:items-stretch"
          : size === "sm"
            ? "flex-row items-start gap-4 p-4"
            : "flex-col",
        className,
      )}
    >
      <Thumbnail post={post} variant={thumbnail} />
      <div
        className={cx(
          "flex min-w-0 flex-1 flex-col",
          size === "sm" ? "gap-1.5" : "mt-5",
          size === "lg" && "md:mt-0 md:justify-center",
        )}
      >
        <MetaRow post={post} locale={locale} />
        <Heading
          className={cx(
            "font-display font-bold leading-[128%] tracking-[-0.01em] text-base-content transition-colors duration-200 group-hover:text-primary",
            size === "lg"
              ? "mt-3 text-2xl leading-[115%] sm:text-3xl"
              : size === "sm"
                ? "mt-0.5 text-base leading-[125%] sm:text-lg"
                : "mt-3 text-xl",
          )}
        >
          {post.title}
        </Heading>
        <p
          className={cx(
            "font-body text-muted leading-[155%]",
            size === "sm"
              ? "line-clamp-2 text-[13px]"
              : size === "lg"
                ? "mt-2 line-clamp-3 text-sm sm:text-[15px]"
                : "mt-2 line-clamp-2 text-sm",
          )}
        >
          {post.description}
        </p>
        <span
          className={cx(
            "inline-flex w-fit items-center gap-1.5 font-body text-sm font-semibold leading-[18px] text-primary transition-all duration-200 group-hover:gap-2.5",
            size === "sm" ? "mt-2" : "mt-4",
          )}
        >
          {readLabel(locale)}
          <span className="ph-arrow-right-bold size-3.5" aria-hidden="true" />
        </span>
      </div>
    </Card>
  );
};

/** A blog post card in three sizes, in the warm editorial preview style. */
export const BlogCard = ({
  post,
  locale = "en",
  size = "md",
  id,
  className,
}: BlogCardProps): ReactElement => (
  <EditorialCard post={post} locale={locale} size={size} id={id} className={className} />
);
