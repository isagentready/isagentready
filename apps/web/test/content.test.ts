/**
 * The blog content, the feeds, the sitemap and the Markdown negotiation, with local data only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { chartColorNames } from "@isagentready/ui/chart-colors";
import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import { blogComponents } from "../src/blog/mdx-components.tsx";
import { describe, expect, it } from "vite-plus/test";
import { getPost, isPostFrontMatter, listPosts, relatedPosts } from "../src/blog/posts.ts";
import { atomFeed } from "../src/server/feed.ts";
import { markdownResponse, mergeVary, prefersMarkdown } from "../src/server/site-markdown.ts";
import { scanSitemap, sitemapIndex, staticSitemap } from "../src/server/sitemap.ts";
import { sites } from "../src/shell/site.ts";
import { usesItalic } from "../italic-usage.ts";
import { parseFrontMatter } from "../vite-front-matter.ts";

const contentDir = new URL("../content/blog/", import.meta.url);

type MdxBody = ComponentType<{
  readonly components?: Readonly<Record<string, ComponentType<never>>>;
}>;
type MdxModule = { readonly default: MdxBody };

const postBodies = import.meta.glob<MdxModule>("../content/blog/*/*.mdx", { eager: true });
const fixtures = import.meta.glob<MdxModule>("./fixtures/chart-colors/*.mdx", { eager: true });
/** Each value of a `color` or `trackColor` key, at any depth. A value that is not a string stays as JSON. */
const colorValues = (value: unknown): ReadonlyArray<string> => {
  if (Array.isArray(value)) {
    return value.flatMap(colorValues);
  }
  if (typeof value !== "object" || value === null) {
    return [];
  }
  return Object.entries(value).flatMap(([key, item]) => {
    if (key !== "color" && key !== "trackColor") {
      return colorValues(item);
    }
    return typeof item === "string" ? [item] : [JSON.stringify(item)];
  });
};

const htmlEntities: Readonly<Record<string, string>> = {
  "&quot;": '"',
  "&#x27;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

/**
 * Renders an MDX body and returns the colors in the `data-config` of each chart. The colors come
 * from the server HTML, so a chart that the post imports itself is checked, the quote style does
 * not matter, and a code sample has no chart.
 */
const renderedChartColors = (body: MdxBody): ReadonlyArray<string> => {
  const html = renderToString(createElement(body, { components: blogComponents(1) }));
  return [...html.matchAll(/data-config="([^"]*)"/g)].flatMap(([, encoded = ""]) =>
    colorValues(
      JSON.parse(
        encoded.replaceAll(
          /&(?:quot|#x27|lt|gt|amp);/g,
          (entity) => htmlEntities[entity] ?? entity,
        ),
      ),
    ),
  );
};

describe("blog content", () => {
  it("has the same posts in both locales", () => {
    const en = readdirSync(new URL("en/", contentDir)).toSorted();
    const nl = readdirSync(new URL("nl/", contentDir)).toSorted();
    expect(en).toEqual(nl);
    expect(
      listPosts("en")
        .map((post) => `${post.slug}.mdx`)
        .toSorted(),
    ).toEqual(en);
  });

  it("has valid front matter in each file", () => {
    for (const post of listPosts("en")) {
      expect(isPostFrontMatter({ ...post, tags: [...post.tags] })).toBe(true);
    }
    expect(isPostFrontMatter({ slug: "x", title: "x" })).toBe(false);
    expect(isPostFrontMatter({ ...listPosts("en")[0], publishedAt: "March 2026" })).toBe(false);
  });

  it("collects the chart colors from rendered MDX, not from the source text", () => {
    const fixture = (name: string): ReadonlyArray<string> => {
      const body = fixtures[`./fixtures/chart-colors/${name}.mdx`];
      return body === undefined ? [`missing fixture ${name}`] : renderedChartColors(body.default);
    };
    expect(fixture("constant")).toEqual(["default"]);
    expect(fixture("template-literal")).toEqual(["default"]);
    expect(fixture("code-sample")).toEqual([]);
    expect(fixture("direct-import")).toEqual(["default"]);
    expect(fixture("numeric")).toEqual(["123"]);
  });

  it("uses only chart color names that the chart theme defines", () => {
    const validChartColors = new Set(chartColorNames);
    const invalid: Array<string> = [];
    let checked = 0;
    for (const [path, body] of Object.entries(postBodies)) {
      for (const color of renderedChartColors(body.default)) {
        checked += 1;
        if (!validChartColors.has(color)) {
          invalid.push(`${path}: ${color}`);
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(invalid).toEqual([]);
  });

  it("gives each element of a post body its own id", () => {
    // A heading and a chart with the same id break the fragment link to the heading, and the
    // labels that refer to an id.
    const duplicates: Array<string> = [];
    for (const [path, body] of Object.entries(postBodies)) {
      const html = renderToString(createElement(body.default, { components: blogComponents(1) }));
      const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id = ""]) => id);
      const repeated = new Set(ids.filter((id, index) => ids.indexOf(id) !== index));
      duplicates.push(...[...repeated].map((id) => `${path}: ${id}`));
    }
    expect(duplicates).toEqual([]);
  });

  it("orders the posts newest first, with the Phoenix order for equal dates", () => {
    const dates = listPosts("en").map((post) => post.publishedAt);
    expect(dates).toEqual(dates.toSorted().toReversed());
    const sameDay = listPosts("en").filter((post) => post.publishedAt === "2026-03-16");
    expect(sameDay.map((post) => post.slug)).toEqual([
      "content-negotiation-for-ai-agents-why-sentry-serves-markdown-over-html",
      "vercel-agent-browser-why-a-cli-beats-mcp-for-browser-automation",
    ]);
  });

  it("gives the Dutch metadata on the Dutch list", () => {
    expect(getPost("nl", "what-is-ai-agent-readiness")?.title).toBe(
      "Wat is AI agent readiness en waarom heeft je website het nodig?",
    );
  });

  it("finds related posts by shared tags", () => {
    const post = getPost("en", "what-is-webmcp-and-why-your-website-needs-it");
    expect(post).toBeDefined();
    const related = post === undefined ? [] : relatedPosts(post, 3);
    expect(related).toHaveLength(3);
    expect(related.every((other) => other.tags.some((tag) => post?.tags.includes(tag)))).toBe(true);
  });

  it("keeps checked posts on single-line elements, so MDX adds no paragraphs", () => {
    for (const filePath of [
      "en/what-is-webmcp-and-why-your-website-needs-it.mdx",
      "en/what-is-ai-agent-readiness.mdx",
      "nl/what-is-ai-agent-readiness.mdx",
    ]) {
      const file = readFileSync(new URL(filePath, contentDir), "utf8");
      const body = file.split("---\n").slice(2).join("---\n");
      const textLines = body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "" && !line.startsWith("<"));
      expect(textLines).toEqual([]);
    }
  });

  it("describes the four methodology 2027-01 categories in what-is-ai-agent-readiness", () => {
    const validChartColors = new Set(chartColorNames);
    for (const [locale, expected, forbidden] of [
      [
        "en",
        [
          "methodology 2027-01",
          "Access and discovery (35%)",
          "Readable content (35%)",
          "Interaction (15%, when applicable)",
          "Agent interfaces (15%, when advertised)",
          "Experimental protocols",
        ],
        [
          "five categories",
          "five weighted categories",
          "across 5 categories",
          "name</inlinecode> and <inlinecode>url</inlinecode> match your own host",
        ],
      ],
      [
        "nl",
        [
          "methodologie 2027-01",
          "Toegang en vindbaarheid (35%)",
          "Leesbare inhoud (35%)",
          "Interactie (15%, wanneer van toepassing)",
          "Agent-interfaces (15%, wanneer aangeboden)",
          "Experimentele protocollen",
        ],
        [
          "vijf categorieën",
          "vijf gewogen categorieën",
          "across 5 categories",
          "name</inlinecode> en <inlinecode>url</inlinecode> op je eigen domein",
        ],
      ],
    ] as const) {
      const post = getPost(locale, "what-is-ai-agent-readiness");
      expect(post?.updatedAt).toBe("2026-12-07");

      const file = readFileSync(
        new URL(`${locale}/what-is-ai-agent-readiness.mdx`, contentDir),
        "utf8",
      );
      const body = file.split("---\n").slice(2).join("---\n");
      for (const phrase of expected) {
        expect(body).toContain(phrase);
      }
      for (const phrase of forbidden) {
        expect(body.toLowerCase()).not.toContain(phrase.toLowerCase());
      }

      const barMatch = /<SegmentedBar\b[^>]*segments=\{(\[[^\n]*?\])\}/.exec(body);
      expect(barMatch).not.toBeNull();
      const parsed: unknown = JSON.parse(barMatch?.[1] ?? "[]");
      expect(Array.isArray(parsed)).toBe(true);
      const segments = Array.isArray(parsed) ? parsed : [];
      const values = segments.map((item: unknown) =>
        typeof item === "object" && item !== null && "value" in item ? item.value : null,
      );
      const colors = segments.map((item: unknown) =>
        typeof item === "object" &&
        item !== null &&
        "color" in item &&
        typeof item.color === "string"
          ? item.color
          : "",
      );
      expect(values).toEqual([35, 35, 15, 15]);
      expect(colors.every((color) => validChartColors.has(color))).toBe(true);
    }
  });
});

describe("feed", () => {
  it("escapes the text and orders the entries like the posts", () => {
    const posts = listPosts("en").slice(0, 2);
    const feed = atomFeed("https://isagentready.com", "en", posts, "2026-12-02");
    expect(
      feed.startsWith(
        '<?xml version="1.0" encoding="UTF-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom">',
      ),
    ).toBe(true);
    expect(feed).toContain(`<updated>${posts[0]?.publishedAt ?? ""}T00:00:00Z</updated>`);
    expect(atomFeed("https://isagentready.com", "en", [], "2026-12-02")).toContain(
      "<updated>2026-12-02T00:00:00Z</updated>",
    );
    const unsafe = atomFeed(
      "https://isagentready.com",
      "en",
      posts.slice(0, 1).map((post) => ({ ...post, slug: "x", title: "<b>&\"'" })),
      "2026-12-02",
    );
    expect(unsafe).toContain("<title>&lt;b&gt;&amp;&quot;&apos;</title>");
  });
});

describe("sitemap", () => {
  const input = {
    site: sites.isagentready,
    scannedDomains: Array.from({ length: 401 }, (_, index) => ({
      domain: `site-${index}.example`,
      completedAt: index === 0 ? "2026-11-30T10:00:00Z" : null,
    })),
    posts: listPosts("en"),
    industrySlugs: ["news"],
    toolPaths: ["/tools/robots-txt-tester"],
    checkpointIds: ["ia.robots-txt"],
  };

  it("lists the static sitemap and one file per 400 scanned domains", () => {
    const index = sitemapIndex(input);
    expect(index).toContain("<loc>https://isagentready.com/sitemaps/static.xml</loc>");
    expect(index).toContain(
      "<loc>https://isagentready.com/sitemaps/scans-2.xml</loc><lastmod>2026-11-30</lastmod>",
    );
    expect(index).not.toContain("scans-3.xml");
  });

  it("gives each page in both locales with the hreflang alternates", () => {
    const sitemap = staticSitemap(input);
    expect(sitemap).toContain(
      "<loc>https://isagentready.com/nl/methodology/checkpoints/ia.robots-txt</loc>",
    );
    expect(sitemap).toContain(
      '<xhtml:link rel="alternate" hreflang="x-default" href="https://isagentready.com/en/rankings/news"/>',
    );
  });

  it("leaves out the main site pages on webmcpaudit.com", () => {
    const sitemap = staticSitemap({ ...input, site: sites.webmcpaudit, posts: [] });
    expect(sitemap).not.toContain("/developers");
    expect(sitemap).not.toContain("/blog");
  });

  it("gives a 404 for a scan page that does not exist", () => {
    expect(scanSitemap(input, "scans-2.xml")).toContain("site-400.example");
    expect(scanSitemap(input, "scans-3.xml")).toBeNull();
    expect(scanSitemap(input, "scans-0.xml")).toBeNull();
    expect(scanSitemap(input, "../etc.xml")).toBeNull();
  });
});

describe("prefersMarkdown", () => {
  it.each([
    ["text/markdown", true],
    ["text/markdown, text/html;q=0.5", true],
    ["text/html, text/markdown", false],
    ["text/markdown;q=0", false],
    ["*/*", false],
    [null, false],
    ["text/html;q=0.5, text/markdown;q=0.5", false],
    ["text/markdown;q=abc", false],
  ])("%s gives %s", (accept, expected) => {
    expect(prefersMarkdown(accept)).toBe(expected);
  });
});

describe("mergeVary and markdownResponse", () => {
  it("merges additional Vary headers without case-insensitive duplicates", () => {
    expect(mergeVary(null, "Accept")).toBe("Accept");
    expect(mergeVary("Accept-Encoding", "Accept")).toBe("Accept-Encoding, Accept");
    expect(mergeVary("accept, Accept-Language", "Accept")).toBe("accept, Accept-Language");
    expect(mergeVary("*", "Accept")).toBe("*");
  });

  it("always sends Vary: Accept from markdownResponse, preserving earlierVary", () => {
    expect(markdownResponse(200, "# Hi", null).headers.get("vary")).toBe("Accept");
    expect(markdownResponse(200, "# Hi", "Accept-Language").headers.get("vary")).toBe(
      "Accept-Language, Accept",
    );
  });
});

describe("parseFrontMatter", () => {
  it("reads one JSON value per line", () => {
    expect(
      parseFrontMatter(
        '---\nslug: "a"\ntags: ["x","y"]\nreadingTime: 6\n---\n\n<ProseText>Body</ProseText>\n',
      ),
    ).toEqual({ slug: "a", tags: ["x", "y"], readingTime: 6 });
  });

  it("gives no fields without front matter", () => {
    expect(parseFrontMatter("<ProseText>Body</ProseText>\n")).toEqual({});
  });
});

describe("usesItalic", () => {
  it("finds an em or i element in the body", () => {
    expect(usesItalic('---\nslug: "a"\n---\n<ProseText>A <em>why</em> b</ProseText>\n')).toBe(true);
    expect(usesItalic("<ProseText>A <i>why</i></ProseText>\n")).toBe(true);
  });

  it("ignores other elements, the front matter and code blocks", () => {
    expect(usesItalic("<ProseText>An <emphasis-free /> <img /> body</ProseText>\n")).toBe(false);
    expect(usesItalic('---\ntitle: "<em>x</em>"\n---\nBody\n')).toBe(false);
    expect(usesItalic("```html\n<em>x</em>\n```\n")).toBe(false);
  });

  it("finds Markdown emphasis", () => {
    expect(usesItalic("A *why* b\n")).toBe(true);
    expect(usesItalic("A _why_ b\n")).toBe(true);
    expect(usesItalic("A ***why*** b\n")).toBe(true);
    expect(usesItalic("<ProseText>\n\nA *why* b\n\n</ProseText>\n")).toBe(true);
  });

  it("finds an em or i element in an expression or an attribute", () => {
    expect(usesItalic("A {<em>why</em>} b\n")).toBe(true);
    expect(usesItalic("<span children={<i>why</i>} />\n")).toBe(true);
    expect(usesItalic("{[1].map(() => <span><em>why</em></span>)}\n")).toBe(true);
  });

  it("finds an em or i element through a component alias", () => {
    expect(usesItalic('export const Tag = "em"\n\n<Tag>why</Tag>\n')).toBe(true);
    expect(usesItalic("export const Tag = 'i'\n\nA <Tag>why</Tag> b\n")).toBe(true);
    expect(usesItalic('export const A = "em"\nexport const B = A\n\n<B>why</B>\n')).toBe(true);
    expect(usesItalic('export const Tag = "em"\n\n{<span><Tag>why</Tag></span>}\n')).toBe(true);
    expect(usesItalic("export const Tag = `i`\n\n<Tag>why</Tag>\n")).toBe(true);
    expect(usesItalic('export const Tag = x ? "em" : "span"\n\n<Tag>why</Tag>\n')).toBe(true);
  });

  it("ignores an alias of another element and an unused alias", () => {
    expect(usesItalic('export const Tag = "strong"\n\n<Tag>why</Tag>\n')).toBe(false);
    expect(usesItalic('export const Tag = "em"\n\nBody\n')).toBe(false);
    expect(usesItalic('export const Tag = "em"\n\n<Other>why</Other>\n')).toBe(false);
  });

  it("ignores a constant that a rendered element does not use", () => {
    // A lowercase tag is an HTML element, also when a constant has the same name.
    expect(usesItalic('export const mark = "em"\n\n<mark>why</mark>\n')).toBe(false);
    // A constant named i is not the element i.
    expect(usesItalic('export const i = "span", Tag = i\n\n<Tag>why</Tag>\n')).toBe(false);
    // A let binding can change before the body renders.
    expect(
      usesItalic('export let Tag = "em"\nexport const actual = (Tag = "span")\n\n<Tag>why</Tag>\n'),
    ).toBe(false);
    // A constant in a function body is not visible to the post body.
    expect(
      usesItalic(
        'export const Tag = "span"\nexport const f = () => { const Tag = "em"; return Tag }\n\n<Tag>why</Tag>\n',
      ),
    ).toBe(false);
  });

  it("resolves an element name through the nearest binding", () => {
    // A callback parameter shadows the module constant.
    expect(usesItalic('export const Tag = "em"\n\n{(Tag => <Tag>why</Tag>)("span")}\n')).toBe(
      false,
    );
    // A function-body constant, a catch parameter and a block constant also shadow it.
    expect(
      usesItalic(
        'export const Tag = "em"\n\n{(() => { const Tag = "span"; return <Tag>why</Tag> })()}\n',
      ),
    ).toBe(false);
    expect(
      usesItalic(
        'export const Tag = "em"\n\n{(() => { try {} catch (Tag) { return <Tag>why</Tag> } })()}\n',
      ),
    ).toBe(false);
    expect(
      usesItalic(
        'export const Tag = "em"\n\n{(() => { if (true) { var Tag = "span" } return <Tag>why</Tag> })()}\n',
      ),
    ).toBe(false);
    // An inner binding does not hide the module constant outside its scope.
    expect(
      usesItalic(
        'export const Tag = "em"\nexport const f = (Tag) => Tag\n\n{(() => { const Other = "span"; return <Tag>why</Tag> })()}\n',
      ),
    ).toBe(true);
  });

  it("finds an em or i element through a constant in a function body", () => {
    expect(usesItalic('{(() => { const Tag = "i"; return <Tag>why</Tag> })()}\n')).toBe(true);
    expect(usesItalic('{(() => { const A = "em"; const B = A; return <B>why</B> })()}\n')).toBe(
      true,
    );
  });

  it("finds an em or i element through an object member", () => {
    expect(
      usesItalic('export const Tags = { Stress: "em" }\n\n<Tags.Stress>why</Tags.Stress>\n'),
    ).toBe(true);
    expect(
      usesItalic('export const Tags = { a: { b: "i" } }\n\n{<Tags.a.b>why</Tags.a.b>}\n'),
    ).toBe(true);
    expect(
      usesItalic(
        'export const Base = { Stress: "em" }\nexport const Tags = { ...Base }\n\n<Tags.Stress>why</Tags.Stress>\n',
      ),
    ).toBe(true);
    expect(
      usesItalic(
        'export const Tags = { Stress: "em" }\nexport const Tag = Tags.Stress\n\n<Tag>why</Tag>\n',
      ),
    ).toBe(true);
    expect(
      usesItalic(
        'export const Tags = { Stress: "em" }\nexport const Tag = Tags["Stress"]\n\n<Tag>why</Tag>\n',
      ),
    ).toBe(true);
    expect(
      usesItalic(
        'export const Tags = { Stress: "em", Loud: "strong" }\n\n<Tags.Loud>why</Tags.Loud>\n',
      ),
    ).toBe(false);
  });

  it("finds an em or i element through a destructured constant", () => {
    expect(usesItalic('export const [Tag] = ["em"]\n\n<Tag>why</Tag>\n')).toBe(true);
    expect(usesItalic('export const { Stress: Tag } = { Stress: "i" }\n\n<Tag>why</Tag>\n')).toBe(
      true,
    );
    expect(usesItalic('export const { Tag = "em" } = {}\n\n<Tag>why</Tag>\n')).toBe(true);
    expect(usesItalic('export const [, Tag] = ["em", "span"]\n\n<Tag>why</Tag>\n')).toBe(false);
    expect(usesItalic('{((Tag = "em") => <Tag>why</Tag>)()}\n')).toBe(true);
  });

  it("counts an imported element name, because the check does not read other modules", () => {
    expect(
      usesItalic('import { em as Stress } from "./tags.mjs"\n\n{<Stress>why</Stress>}\n'),
    ).toBe(true);
    expect(
      usesItalic('import * as Tags from "./tags.mjs"\n\n<Tags.Stress>why</Tags.Stress>\n'),
    ).toBe(true);
  });

  it("hides a binding only from the code that can see it", () => {
    // A var in the function body is not visible to a parameter default.
    expect(
      usesItalic(
        'export const Tag = "em"\n\n{((child = <Tag/>) => { var Tag; return child })()}\n',
      ),
    ).toBe(true);
    // A var in a class static block stays in that block.
    expect(
      usesItalic('export const Tag = "em"\nexport class C { static { var Tag } }\n\n<Tag/>\n'),
    ).toBe(true);
    // A case declaration is not visible to the switch discriminant.
    expect(
      usesItalic(
        'export const Tag = "em"\n\n{(() => { let child; switch (child = <Tag/>) { default: const Tag = "span" } return child })()}\n',
      ),
    ).toBe(true);
    // The post body gets the page props, not an exported constant named props.
    expect(
      usesItalic(
        'export const props = { Tag: "em" }\n\n{(() => { const Tag = props.Tag ?? "span"; return <Tag/> })()}\n',
      ),
    ).toBe(false);
  });

  it("reads an array item only through its exact index", () => {
    expect(usesItalic('export const Tags = ["em"], Tag = Tags["00"] ?? "span"\n\n<Tag/>\n')).toBe(
      false,
    );
  });

  it("keeps one copy of each value when aliases join again", () => {
    // Each level doubles the alias paths. Without one copy of each value, the list grows as 2^n.
    const levels = Array.from(
      { length: 30 },
      (_, index) => `export const A${index + 1} = A${index} || A${index}\n`,
    ).join("");
    expect(usesItalic(`export const A0 = "em"\n${levels}\n<A30>why</A30>\n`)).toBe(true);
  });

  it("keeps one copy of each value when members join again", () => {
    const levels = Array.from(
      { length: 30 },
      (_, index) => `export const A${index + 1} = { next: A${index} || A${index} }\n`,
    ).join("");
    const path = Array.from({ length: 30 }, () => "next").join(".");
    expect(
      usesItalic(
        `export const A0 = "em"\n${levels}export const Tag = A30.${path}\n\n<Tag>why</Tag>\n`,
      ),
    ).toBe(true);
  });

  it("reads no array item through a key above the largest index", () => {
    expect(usesItalic('export const Tag = [...["em"]][4294967295] ?? "span"\n\n<Tag/>\n')).toBe(
      false,
    );
  });

  it("keeps the fields of each object that a spread can copy", () => {
    expect(
      usesItalic(
        'export const A = { T: "em" }, B = { T: "span" }, M = A || B || A, Tags = { ...M }\n\n<Tags.T/>\n',
      ),
    ).toBe(true);
    expect(
      usesItalic('export const Tags = { ...(true ? { A: "em" } : { A: "span" }) }\n\n<Tags.A/>\n'),
    ).toBe(true);
  });

  it("finds an em or i element through a computed key with a known value", () => {
    expect(usesItalic('export const key = "tag", Tags = { [key]: "em" }\n\n<Tags.tag/>\n')).toBe(
      true,
    );
    expect(usesItalic('export const Tags = { ["tag"]: "i" }\n\n<Tags.tag/>\n')).toBe(true);
    expect(
      usesItalic('export const k = x ? "a" : "b", Tags = { a: "span", [k]: "em" }\n\n<Tags.a/>\n'),
    ).toBe(true);
    expect(usesItalic('export const key = "other", Tags = { [key]: "em" }\n\n<Tags.tag/>\n')).toBe(
      false,
    );
  });

  it("finds an em or i element through a rest element", () => {
    expect(
      usesItalic('export const [first, ...Tags] = ["span", "em"], [Tag] = Tags\n\n<Tag/>\n'),
    ).toBe(true);
    expect(
      usesItalic('export const [first, ...Tags] = ["em", "span"], [Tag] = Tags\n\n<Tag/>\n'),
    ).toBe(false);
    expect(usesItalic('export const { a, ...Tags } = { a: "span", b: "em" }\n\n<Tags.b/>\n')).toBe(
      true,
    );
    expect(usesItalic('export const { b, ...Tags } = { a: "span", b: "em" }\n\n<Tags.b/>\n')).toBe(
      false,
    );
  });

  it("finds an em or i element through a destructured or indexed string", () => {
    expect(usesItalic('export const [Tag] = "i"\n\n<Tag/>\n')).toBe(true);
    expect(usesItalic('export const [, ...Tags] = "ai", [Tag] = Tags\n\n<Tag/>\n')).toBe(true);
    expect(usesItalic('export const Tag = "ai"[1]\n\n<Tag/>\n')).toBe(true);
    expect(usesItalic('export const [Tag] = "em"\n\n<Tag/>\n')).toBe(false);
    expect(usesItalic('export const Tag = [..."i"][0]\n\n<Tag/>\n')).toBe(true);
  });

  it("keeps the old field values when a computed key or a spread can miss the field", () => {
    expect(
      usesItalic(
        'export const key = false ? "tag" : true, Tags = { tag: "em", [key]: "span" }\n\n<Tags.tag/>\n',
      ),
    ).toBe(true);
    expect(
      usesItalic(
        'export const key = "tag", Tags = { tag: "em", ...(false ? { [key]: "span" } : {}) }\n\n<Tags.tag/>\n',
      ),
    ).toBe(true);
    expect(
      usesItalic(
        'export const Tags = { tag: "em", ...(false ? { tag: "span" } : {}) }\n\n<Tags.tag/>\n',
      ),
    ).toBe(true);
  });

  it("reads the indexed fields of an object in an array pattern or a spread", () => {
    const tags =
      'export const tags = { 0: "em", length: 1, [Symbol.iterator]: Array.prototype.values }';
    expect(usesItalic(`${tags}, [Tag] = tags\n\n<Tag/>\n`)).toBe(true);
    expect(usesItalic(`${tags}, [Tag] = [...tags]\n\n<Tag/>\n`)).toBe(true);
    expect(usesItalic(`${tags}, [, ...Tags] = tags, [Tag] = Tags\n\n<Tag/>\n`)).toBe(true);
  });

  it(
    "copies one rest object for a source that joins the same object again",
    { timeout: 1000 },
    () => {
      // Without one copy per object, each level doubles the copies. At 22 levels, that takes
      // seconds and runs past the time limit of this test.
      const chain = Array.from(
        { length: 22 },
        (_, index) => `export const { ...A${index + 1} } = A${index} || A${index}\n`,
      ).join("");
      expect(usesItalic(`export const A0 = { Tag: "span" }\n${chain}\n<A22.Tag/>\n`)).toBe(false);
    },
  );

  it(
    "copies one rest object when two rest elements of the same source join again",
    { timeout: 1000 },
    () => {
      // Without one copy per source value, each level doubles the copies.
      const chain = Array.from({ length: 22 }, (_, index) => {
        const [level, previous] = [index + 1, `A${index}`];
        return `export const { ...L${level} } = ${previous}, { ...R${level} } = ${previous}, A${level} = L${level} || R${level}\n`;
      }).join("");
      expect(usesItalic(`export const A0 = { Tag: "span" }\n${chain}\n<A22.Tag/>\n`)).toBe(false);
    },
  );

  it("reads one character of a long string through a known index", { timeout: 1000 }, () => {
    const reads = Array.from({ length: 1024 }, (_, index) => `text[${index}]`).join(", ");
    expect(
      usesItalic(
        `export const text = "${"a".repeat(32768)}", Tags = [${reads}], Tag = Tags[0]\n\n<Tag/>\n`,
      ),
    ).toBe(false);
    expect(
      usesItalic('export const text = "ai", Tag = text[2] ?? text["01"] ?? "span"\n\n<Tag/>\n'),
    ).toBe(false);
  });

  it("removes the literal keys of a pattern from an object rest", () => {
    expect(
      usesItalic(
        'export const k = "b", { [k]: b, a, ...rest } = { a: "em" }, Tag = rest.a ?? "span"\n\n<Tag/>\n',
      ),
    ).toBe(false);
  });

  it("reads the indices of an array or a string in an object rest", () => {
    expect(usesItalic('export const { ...rest } = ["em"], Tag = rest[0]\n\n<Tag/>\n')).toBe(true);
    expect(usesItalic('export const { ...rest } = "i", Tag = rest[0]\n\n<Tag/>\n')).toBe(true);
    expect(
      usesItalic('export const { 0: a, ...rest } = ["em", "span"], Tag = rest[0]\n\n<Tag/>\n'),
    ).toBe(false);
  });

  it("ends on a constant that refers to itself", () => {
    expect(usesItalic("export const A = B, B = A\n\n<A>why</A>\n")).toBe(false);
    expect(usesItalic("export const Tags = { a: Tags }\n\n<Tags.a.a>why</Tags.a.a>\n")).toBe(false);
  });

  it("counts italic source that does not render, because a missed preload costs more", () => {
    expect(usesItalic("A {false && <em>why</em>} b\n")).toBe(true);
  });

  it("ignores strong text, escaped stars, inline code and strings", () => {
    expect(usesItalic("A **why** b\n")).toBe(false);
    expect(usesItalic("A \\*why\\* b\n")).toBe(false);
    expect(usesItalic("Use `<em>` for stress.\n")).toBe(false);
    expect(usesItalic("<ProseText>Use <code>{'<em>'}</code> here</ProseText>\n")).toBe(false);
    expect(usesItalic('<Figure caption="<em>x</em>" />\n')).toBe(false);
  });
});
