/**
 * The Atom feed of the blog. A port of `IsagentreadyWeb.FeedController`. The text equals the
 * Phoenix output byte for byte.
 */
import { m, type Locale } from "@isagentready/i18n";
import type { Post } from "../blog/posts.ts";

const escapeXml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const entry = (base: string, locale: Locale, post: Post): string =>
  `  <entry>
    <title>${escapeXml(post.title)}</title>
    <link href="${base}/${locale}/blog/${post.slug}" rel="alternate" type="text/html"/>
    <id>${base}/${locale}/blog/${post.slug}</id>
    <published>${post.publishedAt}T00:00:00Z</published>
    <updated>${post.publishedAt}T00:00:00Z</updated>
    <author>
      <name>${escapeXml(post.author)}</name>
      <uri>https://waardenburg.dev</uri>
    </author>
    <summary>${escapeXml(post.description)}</summary>
  </entry>
`;

/** The feed of a locale. `today` is the ISO date for a feed without posts. */
export const atomFeed = (
  base: string,
  locale: Locale,
  posts: ReadonlyArray<Post>,
  today: string,
): string => {
  const updated = `${posts[0]?.publishedAt ?? today}T00:00:00Z`;
  const title = escapeXml(m.default_isagentready_blog_557cd525({}, { locale }));
  const subtitle = escapeXml(
    m.default_articles_about_ai_agent_readiness_and_6d94b65d({}, { locale }),
  );
  const entries = posts.map((post) => entry(base, locale, post)).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${title}</title>
  <subtitle>${subtitle}</subtitle>
  <link href="${base}/${locale}/blog" rel="alternate" type="text/html"/>
  <link href="${base}/${locale}/feed.xml" rel="self" type="application/atom+xml"/>
  <id>${base}/${locale}/blog</id>
  <updated>${updated}</updated>
  <author>
    <name>Bart Waardenburg</name>
    <uri>https://waardenburg.dev</uri>
  </author>
${entries}
</feed>`.trim();
};
