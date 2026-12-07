/** Port of `test/isagentready/tools/llms_txt_generator_test.exs`, plus the bounds of the port. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { NameRequired, ToolTimeout, UnexpectedStatus, Unreachable } from "../src/Errors.ts";
import { draft, draftBudget } from "../src/internal/Llms.ts";
import { draftLlmsTxt, draftSections, render } from "../src/LlmsTxtGenerator.ts";
import { memoryToolQuota } from "../src/Quota.ts";
import { parseTarget } from "../src/Target.ts";
import { makeStub, page, text } from "./support/stub-fetcher.ts";

const homepage = `<!DOCTYPE html>
<html lang="en">
  <head>
    <title>Example Shop | Home</title>
    <meta name="description" content="  Handmade  furniture from Utrecht. ">
    <meta property="og:site_name" content="Example Shop">
  </head>
  <body><h1>Welcome</h1></body>
</html>
`;

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/about</loc></url>
  <url><loc>https://example.com/blog/first-post</loc></url>
  <url><loc>https://example.com/blog/second_post.html</loc></url>
  <url><loc>https://other.example/blog/foreign</loc></url>
</urlset>
`;

const home = { "https://example.com": page(homepage) };

const siteText = {
  "https://example.com/robots.txt": text(
    200,
    "User-agent: *\nAllow: /\nSitemap: https://example.com/custom-sitemap.xml\n",
  ),
  "https://example.com/custom-sitemap.xml": text(200, sitemap, "application/xml"),
};

const target = Effect.orDie(parseTarget("example.com"));

/** The em dash title separator (U+2014), built from its code point. */
const emDash = String.fromCodePoint(0x2014);

describe("render", () => {
  it.effect("writes the llmstxt.org layout: H1, blockquote, details and sections", () =>
    Effect.gen(function* () {
      expect(
        yield* render({
          name: "  Example Shop ",
          summary: "Handmade furniture\nfrom Utrecht.",
          details: "We ship to the EU.",
          sections: "## Pages\n\n- [About](https://example.com/about)\n",
        }),
      ).toBe(
        "# Example Shop\n\n> Handmade furniture from Utrecht.\n\nWe ship to the EU.\n\n## Pages\n\n- [About](https://example.com/about)\n",
      );
    }),
  );

  it.effect("leaves out empty optional parts", () =>
    Effect.gen(function* () {
      expect(yield* render({ name: "Example Shop", summary: " " })).toBe("# Example Shop\n");
    }),
  );

  it.effect("requires a site name, because llms.txt starts with an H1", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(render({ name: " ", summary: "x" }))).toEqual(new NameRequired());
      expect(yield* Effect.flip(render({ name: 42 }))).toEqual(new NameRequired());
    }),
  );

  it.effect("keeps the site name on one line", () =>
    Effect.gen(function* () {
      expect(yield* render({ name: "Example\nShop" })).toBe("# Example Shop\n");
    }),
  );

  it.effect("keeps non-breaking spaces inside a word, as String.split/1 does", () =>
    Effect.gen(function* () {
      expect(yield* render({ name: "A\u00a0B \u2007C\u202f" })).toBe("# A\u00a0B \u2007C\u202f\n");
    }),
  );

  it.effect("cuts a field of many megabytes without a pass over all of it", () =>
    Effect.gen(function* () {
      const sections = Str.repeat("中", 16_000_000);
      expect(Str.charCodeAt(sections, 1)).toEqual(Option.some(0x4e2d));
      const before = process.memoryUsage().heapUsed;
      const output = yield* render({ name: "x", sections });
      expect(output).toBe(`# x\n\n${Str.repeat("中", 50_000)}\n`);
      expect(process.memoryUsage().heapUsed - before).toBeLessThan(32_000_000);
    }),
  );

  it.effect("cuts each field at its limit and joins Windows line ends", () =>
    Effect.gen(function* () {
      const output = yield* render({
        name: Str.repeat("n", 250),
        details: "a\r\nb",
        sections: Str.repeat("s", 50_010),
      });
      const [heading, details, sections] = Str.split(output, "\n\n");
      expect(heading).toBe(`# ${Str.repeat("n", 200)}`);
      expect(details).toBe("a\nb");
      expect(sections).toBe(`${Str.repeat("s", 50_000)}\n`);
    }),
  );
});

describe("draftSections", () => {
  it("groups links by the first path segment and names links from the slug", () => {
    expect(
      draftSections(
        [
          "https://example.com/",
          "https://example.com/about",
          "https://example.com/blog/first-post",
          "https://example.com/blog/second_post.html",
        ],
        "Pages",
      ),
    ).toBe(
      "## Pages\n\n- [About](https://example.com/about)\n\n## Blog\n\n- [First post](https://example.com/blog/first-post)\n- [Second post](https://example.com/blog/second_post.html)\n",
    );
  });

  it("returns an empty string without links", () => {
    expect(draftSections([], "Pages")).toBe("");
  });

  it("puts the pages section first and the other sections in the order of their first link", () => {
    expect(
      draftSections(
        [
          "https://example.com/docs/a",
          "https://example.com/blog/b",
          "https://example.com/team",
          "https://example.com/docs/c",
        ],
        "Pagina's",
      ),
    ).toBe(
      "## Pagina's\n\n- [Team](https://example.com/team)\n\n## Docs\n\n- [A](https://example.com/docs/a)\n- [C](https://example.com/docs/c)\n\n## Blog\n\n- [B](https://example.com/blog/b)\n",
    );
  });

  it("decodes escapes, keeps a broken escape, and escapes the Markdown link characters", () => {
    expect(
      draftSections(
        [
          "https://example.com/caf%C3%A9-menu",
          "https://example.com/100%-off",
          "https://example.com/a b_(c)",
          "https://example.com/[x]",
          "https://example.com/-",
          "https://example.com/contact.php",
        ],
        "Pages",
      ),
    ).toBe(
      "## Pages\n\n- [Café menu](https://example.com/caf%C3%A9-menu)\n- [100% off](https://example.com/100%-off)\n- [A b (c)](https://example.com/a+b_%28c%29)\n- [X](https://example.com/[x])\n- [](https://example.com/-)\n- [Contact](https://example.com/contact.php)\n",
    );
  });
});

describe("draft", () => {
  it.effect("prefills the name, the summary and sitemap sections from the site", () =>
    Effect.gen(function* () {
      const result = yield* draft(yield* target, "Pages");
      expect(result.fields.name).toBe("Example Shop");
      expect(result.fields.summary).toBe("Handmade furniture from Utrecht.");
      expect(result.sitemapUrl).toBe("https://example.com/custom-sitemap.xml");
      expect(result.linkCount).toBe(3);
      expect(result.existing).toBeNull();
      expect(result.fields.sections).toContain(
        "## Blog\n\n- [First post](https://example.com/blog/first-post)",
      );
      expect(result.fields.sections).not.toContain("other.example");
    }).pipe(Effect.provide(makeStub({ page: home, textSameOrigin: siteText }).layer)),
  );

  it.effect("returns an existing llms.txt next to the draft", () =>
    Effect.gen(function* () {
      const result = yield* draft(yield* target);
      expect(result.existing).toEqual({
        url: "https://example.com/llms.txt",
        body: "# Example Shop\n\n> Furniture.\n\n- [About](https://example.com/about)",
        valid: true,
      });
    }).pipe(
      Effect.provide(
        makeStub({
          page: home,
          textSameOrigin: {
            ...siteText,
            "https://example.com/llms.txt": text(
              200,
              "# Example Shop\n\n> Furniture.\n\n- [About](https://example.com/about)\n",
              "text/markdown",
            ),
          },
        }).layer,
      ),
    ),
  );

  it.effect("follows one sitemap index level", () =>
    Effect.gen(function* () {
      const result = yield* draft(yield* target, "Pages");
      expect(result.fields.sections).toContain(
        "- [Getting started](https://example.com/docs/getting-started)",
      );
      expect(result.sitemapUrl).toBe("https://example.com/sitemap.xml");
    }).pipe(
      Effect.provide(
        makeStub({
          page: home,
          textSameOrigin: {
            "https://example.com/sitemap.xml": text(
              200,
              '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://example.com/sitemap-docs.xml</loc></sitemap></sitemapindex>',
              "application/xml",
            ),
            "https://example.com/sitemap-docs.xml": text(
              200,
              '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/docs/getting-started</loc></url></urlset>',
              "application/xml",
            ),
          },
        }).layer,
      ),
    ),
  );

  it.effect("reads at most 2 children of an index and no index below an index", () => {
    const index = (children: ReadonlyArray<string>): string =>
      `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Arr.join(
        Arr.map(children, (child) => `<sitemap><loc>${child}</loc></sitemap>`),
        "",
      )}</sitemapindex>`;
    const urlset = (loc: string): string =>
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${loc}</loc></url></urlset>`;
    const stub = makeStub({
      page: home,
      textSameOrigin: {
        "https://example.com/sitemap.xml": text(
          200,
          index([
            "https://other.example/s.xml",
            "https://example.com/nested.xml",
            "https://example.com/a.xml",
            "https://example.com/b.xml",
          ]),
        ),
        "https://example.com/nested.xml": text(200, index(["https://example.com/a.xml"])),
        "https://example.com/a.xml": text(200, urlset("https://example.com/docs/a")),
        "https://example.com/b.xml": text(200, urlset("https://example.com/docs/b")),
      },
    });
    return Effect.gen(function* () {
      const result = yield* draft(yield* target, "Pages");
      expect(result.linkCount).toBe(1);
      expect(Arr.map(stub.calls, (call) => call.url)).not.toContain("https://example.com/b.xml");
    }).pipe(Effect.provide(stub.layer));
  });

  it.effect("keeps at most 30 links, without duplicates and without the root", () => {
    const locs = [
      "https://example.com/",
      "https://example.com/p0",
      ...Arr.makeBy(40, (index) => `https://example.com/p${index}`),
    ];
    const body = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Arr.join(
      Arr.map(locs, (loc) => `<url><loc>${loc}</loc></url>`),
      "",
    )}</urlset>`;
    return Effect.gen(function* () {
      const result = yield* draft(yield* target, "Pages");
      expect(result.linkCount).toBe(30);
      expect(result.fields.sections).toContain("(https://example.com/p29)");
      expect(result.fields.sections).not.toContain("(https://example.com/p30)");
    }).pipe(
      Effect.provide(
        makeStub({
          page: home,
          textSameOrigin: { "https://example.com/sitemap.xml": text(200, body) },
        }).layer,
      ),
    );
  });

  it.effect("takes the name from the title and the domain when no meta tag names the site", () =>
    Effect.gen(function* () {
      const titled = makeStub({
        page: {
          "https://example.com": page(
            `<html><head><title> Docs ${emDash} Example </title><meta property="og:description" content="From og"></head></html>`,
          ),
        },
      });
      const fromTitle = yield* draft(yield* target).pipe(Effect.provide(titled.layer));
      expect(fromTitle.fields.name).toBe("Docs");
      expect(fromTitle.fields.summary).toBe("From og");
      const bare = makeStub({ page: { "https://example.com": page("<html></html>") } });
      const fromDomain = yield* draft(yield* target).pipe(Effect.provide(bare.layer));
      expect(fromDomain.fields.name).toBe("example.com");
      expect(fromDomain.fields.summary).toBe("");
    }),
  );

  it.effect("keeps a title with a non-breaking space before its separator", () =>
    Effect.gen(function* () {
      const stub = makeStub({
        page: {
          "https://example.com": page(
            "<html><head><title>Accueil\u00a0| Boutique</title></head></html>",
          ),
        },
      });
      const result = yield* draft(yield* target).pipe(Effect.provide(stub.layer));
      expect(result.fields.name).toBe("Accueil\u00a0| Boutique");
    }),
  );

  it.effect("skips an empty og:site_name and uses the origin without a final URL", () =>
    Effect.gen(function* () {
      const stub = makeStub({
        page: {
          "https://example.com": page(
            '<html><head><title>Shop | Home</title><meta property="og:site_name" content="  "></head></html>',
            { final_url: "" },
          ),
        },
      });
      const result = yield* draft(yield* target).pipe(Effect.provide(stub.layer));
      expect(result.fields.name).toBe("Shop");
      expect(result.fields.details).toBe("");
      expect(result.baseUrl).toBe("https://example.com");
    }),
  );

  it.effect("names the section of top-level pages Pages by default", () =>
    Effect.gen(function* () {
      const result = yield* draft(yield* target);
      expect(result.fields.sections).toContain("## Pages\n");
    }).pipe(Effect.provide(makeStub({ page: home, textSameOrigin: siteText }).layer)),
  );

  it.effect("ignores the sitemap lines of a robots.txt that is not a 200 text file", () =>
    Effect.gen(function* () {
      for (const robots of [
        text(404, "Sitemap: https://example.com/custom-sitemap.xml\n"),
        text(200, "<!doctype html>\nSitemap: https://example.com/custom-sitemap.xml\n"),
      ]) {
        const stub = makeStub({
          page: home,
          textSameOrigin: { ...siteText, "https://example.com/robots.txt": robots },
        });
        const result = yield* draft(yield* target).pipe(Effect.provide(stub.layer));
        expect(result.sitemapUrl).toBeNull();
      }
    }),
  );

  it.effect("ignores a sitemap that answers with another status than 200", () =>
    Effect.gen(function* () {
      const stub = makeStub({
        page: home,
        textSameOrigin: { "https://example.com/sitemap.xml": text(404, sitemap) },
      });
      const result = yield* draft(yield* target).pipe(Effect.provide(stub.layer));
      expect(result.sitemapUrl).toBeNull();
      expect(result.linkCount).toBe(0);
    }),
  );

  it.effect("reads llms.txt, robots.txt and the sitemap on the origin after a redirect", () => {
    const stub = makeStub({
      page: { "https://example.com": page(homepage, { final_url: "https://www.example.com/" }) },
    });
    return Effect.gen(function* () {
      const result = yield* draft(yield* target);
      expect(result.baseUrl).toBe("https://www.example.com");
      expect(Arr.map(stub.calls, (call) => call.url)).toEqual([
        "https://example.com",
        "https://www.example.com/robots.txt",
        "https://www.example.com/sitemap.xml",
        "https://www.example.com/sitemap_index.xml",
        "https://www.example.com/llms.txt",
      ]);
    }).pipe(Effect.provide(stub.layer));
  });

  it.effect("keeps an existing llms.txt valid UTF-8 when the 64 KB cut splits a character", () => {
    const head = "# Example Shop\n\n";
    const body = `${head}${Str.repeat("a", 64 * 1024 - head.length - 1)}é tail\n`;
    return Effect.gen(function* () {
      const result = yield* draft(yield* target);
      expect(Str.endsWith(result.existing?.body ?? "", "a\uFFFD")).toBe(true);
    }).pipe(
      Effect.provide(
        makeStub({
          page: home,
          textSameOrigin: { "https://example.com/llms.txt": text(200, body) },
        }).layer,
      ),
    );
  });

  it.effect("ignores an empty or HTML llms.txt", () =>
    Effect.gen(function* () {
      for (const body of ["  \n", "<!doctype html><html></html>"]) {
        const stub = makeStub({
          page: home,
          textSameOrigin: { "https://example.com/llms.txt": text(200, body) },
        });
        expect((yield* draft(yield* target).pipe(Effect.provide(stub.layer))).existing).toBeNull();
      }
    }),
  );

  it.effect("fails with a timeout when the site holds the request past the deadline", () =>
    Effect.gen(function* () {
      const slow = makeStub({
        page: { "https://example.com": Effect.as(Effect.sleep("30 seconds"), page(homepage)) },
      });
      const fiber = yield* Effect.forkChild(
        Effect.flip(draft(yield* target).pipe(Effect.provide(slow.layer))),
      );
      yield* TestClock.adjust("20 seconds");
      expect(yield* Fiber.join(fiber)).toEqual(new ToolTimeout());
    }),
  );

  it.effect("reports an unreachable site and an error status", () =>
    Effect.gen(function* () {
      const down = makeStub({});
      expect(yield* Effect.flip(draft(yield* target).pipe(Effect.provide(down.layer)))).toEqual(
        new Unreachable(),
      );
      const error = makeStub({ page: { "https://example.com": page("", { status: 503 }) } });
      expect(yield* Effect.flip(draft(yield* target).pipe(Effect.provide(error.layer)))).toEqual(
        new UnexpectedStatus({ status: 503 }),
      );
    }),
  );

  it("allows exactly the requests of the design", () => {
    expect(draftBudget.maxRequests).toBe(12);
  });
});

describe("draftLlmsTxt", () => {
  it.effect("spends one fetch unit and returns the draft", () =>
    Effect.gen(function* () {
      const caller = { sessionId: "s", clientIp: "203.0.113.9" };
      const result = yield* draftLlmsTxt({ caller, url: "example.com", pagesLabel: "Pages" });
      expect(result.fields.name).toBe("Example Shop");
    }).pipe(Effect.provide(Layer.merge(makeStub({ page: home }).layer, memoryToolQuota))),
  );
});
