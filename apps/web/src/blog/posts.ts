/**
 * The blog posts. A port of `Isagentready.Blog`. Each post is an MDX file in
 * `apps/web/content/blog/<locale>/<slug>.mdx` with typed front matter.
 * `scripts/convert-blog.ts` wrote the files from the HEEx templates of Phoenix.
 */
import type { Locale } from "@isagentready/i18n";
import type { BlogHighlight, BlogPost } from "@isagentready/ui/features/blog-card";

/** The front matter of a post file. */
type PostFrontMatter = {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
  readonly author: string;
  /** The ISO date of the publication. */
  readonly publishedAt: string;
  /** The ISO date of the last editorial update, when the post has one. */
  readonly updatedAt?: string | undefined;
  readonly readingTime: number;
  /** One measured result of the article. The text of the article must contain it. */
  readonly highlight?: BlogHighlight | undefined;
  readonly picture?: "robots" | undefined;
  /** The position in the list of Phoenix. It orders posts with the same date. */
  readonly order: number;
};

export type Post = BlogPost & {
  readonly author: string;
  readonly updatedAt: string | undefined;
  readonly order: number;
  readonly locale: Locale;
  /** True when the body has italic text. The front-matter plugin derives it from the body. */
  readonly usesItalic: boolean;
};

const isStringArray = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

const field = (value: object, key: string): unknown => Reflect.get(value, key);

const isHighlight = (value: unknown): value is BlogHighlight =>
  typeof value === "object" &&
  value !== null &&
  typeof field(value, "value") === "number" &&
  typeof field(value, "total") === "number" &&
  typeof field(value, "label") === "string" &&
  typeof field(value, "caption") === "string";

const isOptionalDate = (value: unknown): boolean =>
  value === undefined || (typeof value === "string" && isoDate.test(value));

/** The type guard of the front matter. A file with wrong front matter fails the unit test. */
export const isPostFrontMatter = (value: unknown): value is PostFrontMatter => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const highlight = field(value, "highlight");
  return (
    typeof field(value, "slug") === "string" &&
    typeof field(value, "title") === "string" &&
    typeof field(value, "description") === "string" &&
    isStringArray(field(value, "tags")) &&
    typeof field(value, "author") === "string" &&
    typeof field(value, "publishedAt") === "string" &&
    isoDate.test(String(field(value, "publishedAt"))) &&
    isOptionalDate(field(value, "updatedAt")) &&
    (highlight === undefined || isHighlight(highlight)) &&
    (field(value, "picture") === undefined || field(value, "picture") === "robots") &&
    typeof field(value, "readingTime") === "number" &&
    typeof field(value, "order") === "number"
  );
};

// The `?frontmatter` query (vite-front-matter.ts) gives the metadata only, so the browser bundle
// does not get each post body.
const frontMatters = import.meta.glob<unknown>("../../content/blog/*/*.mdx", {
  eager: true,
  query: "?frontmatter",
  import: "default",
});

const localeOf = (path: string): Locale | null =>
  path.includes("/blog/nl/") ? "nl" : path.includes("/blog/en/") ? "en" : null;

const toPost = (path: string, value: unknown): ReadonlyArray<Post> => {
  const locale = localeOf(path);
  if (locale === null || !isPostFrontMatter(value)) {
    return [];
  }
  return [
    {
      slug: value.slug,
      title: value.title,
      description: value.description,
      tags: value.tags,
      author: value.author,
      publishedAt: value.publishedAt,
      updatedAt: value.updatedAt,
      readingTime: value.readingTime,
      highlight: value.highlight,
      picture: value.picture,
      order: value.order,
      locale,
      usesItalic: field(value, "usesItalic") === true,
    },
  ];
};

const byDate = (left: Post, right: Post): number =>
  left.publishedAt === right.publishedAt
    ? left.order - right.order
    : left.publishedAt < right.publishedAt
      ? 1
      : -1;

const allPosts: ReadonlyArray<Post> = Object.entries(frontMatters)
  .flatMap(([path, value]) => toPost(path, value))
  .toSorted(byDate);

/** The posts of a locale, newest first, as `Blog.list_posts/1`. */
export const listPosts = (locale: Locale): ReadonlyArray<Post> =>
  allPosts.filter((post) => post.locale === locale);

export const latestPosts = (locale: Locale, count: number): ReadonlyArray<Post> =>
  listPosts(locale).slice(0, count);

export const getPost = (locale: Locale, slug: string): Post | undefined =>
  listPosts(locale).find((post) => post.slug === slug);

/** The tags of all posts, sorted, as `Blog.list_tags/0`. */
export const listTags = (): ReadonlyArray<string> =>
  [...new Set(listPosts("en").flatMap((post) => post.tags))].toSorted();

/** Up to `count` posts with the most shared tags, as `Blog.related_posts/3`. */
export const relatedPosts = (post: Post, count: number): ReadonlyArray<Post> => {
  const tags = new Set(post.tags);
  return listPosts(post.locale)
    .filter((other) => other.slug !== post.slug)
    .map((other) => ({ other, shared: other.tags.filter((tag) => tags.has(tag)).length }))
    .filter(({ shared }) => shared > 0)
    .toSorted((left, right) => right.shared - left.shared)
    .slice(0, count)
    .map(({ other }) => other);
};
