/**
 * The parse5 adapter, the query layer and the serializer. The expected trees
 * are the trees that the HTML5 tree builder of a browser gives with scripting
 * off. Where the Mochiweb tree of Floki differs, the port guide lists the case.
 */
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { defaultTreeAdapter } from "parse5";
import {
  type HtmlElement,
  type HtmlNode,
  maxParsedElements,
  maxParsedUnits,
  maxTreeDepth,
  maxTreeNodes,
  parseDocument,
  parseFragment,
  titleText,
} from "../src/html/parser.ts";
import {
  attribute,
  children,
  compileSelector,
  filterOut,
  find,
  isElement,
  text,
  traverseAndUpdate,
} from "../src/html/query.ts";
import { rawHtml } from "../src/html/serialize.ts";
import { repeat } from "./support/text.ts";

const fragment = (html: string): string => rawHtml(parseFragment(html));

describe("parseDocument", () => {
  it("inserts the html, head and body elements", () => {
    expect(rawHtml(parseDocument("<!doctype html><title>t</title>text <p>x</p>"))).toBe(
      "<html><head><title>t</title></head><body>text <p>x</p></body></html>",
    );
  });

  it("keeps a top-level comment and drops the doctype", () => {
    expect(rawHtml(parseDocument("<!-- a --><!doctype html><p>x"))).toBe(
      "<!-- a --><html><head></head><body><p>x</p></body></html>",
    );
  });

  it("parses noscript content as elements, as a client without scripts", () => {
    const doc = parseDocument("<body><noscript><img src=a alt=b></noscript>");
    expect(attribute(find(doc, "noscript img"), "alt")).toEqual(["b"]);
  });

  it("converts a deeply nested tree without a stack overflow, up to the depth limit", () => {
    const depth = 200_000;
    let node: HtmlNode | undefined = parseDocument(`${repeat("<div>", depth)}x`)[0];
    let levels = 0;
    let last: HtmlElement | undefined;
    while (node !== undefined && typeof node !== "string" && node.kind === "element") {
      levels += 1;
      last = node;
      node = node.children.at(-1);
    }
    // html, body and the div elements down to the depth limit. The deeper divs follow
    // the div at the limit as siblings, and the text node comes last.
    expect(levels).toBe(maxTreeDepth - 1);
    expect(node).toBe("x");
    expect(last?.children).toHaveLength(depth - (maxTreeDepth - 3) + 1);
    expect(find(parseDocument(`${repeat("<div>", depth)}x`), "div")).toHaveLength(depth);
  }, 60_000);

  it("keeps the first nodes up to the node limit", () => {
    // Comments are nodes, not elements, so the element budget of the parser does not apply.
    const doc = parseDocument(`<body>${repeat("<!---->", maxTreeNodes + 10)}`);
    // html, head and body count too.
    expect(Arr.head(find(doc, "body")).pipe(Option.map((body) => body.children.length))).toEqual(
      Option.some(maxTreeNodes - 3),
    );
  }, 60_000);

  // Each `p` closes the open `b` elements, and the text of the next `p` opens a copy of each
  // again: the parser creates about `formatting` squared elements.
  const reopened = (formatting: number): string =>
    `<p>${Arr.join(
      Arr.makeBy(formatting, (index) => `<b id=${index}>`),
      "",
    )}${repeat("<p>x", formatting)}`;

  it.each([
    ["document", parseDocument],
    ["fragment", parseFragment],
  ] as const)(
    "stops the parser of a %s after the token that reaches the element budget",
    (_, parseText) => {
      const created = vi.spyOn(defaultTreeAdapter, "createElement");
      // The comment makes the text new for the cache of parsed documents.
      parseText(`${reopened(600)}<!-- creation count -->`);
      const count = created.mock.calls.length;
      created.mockRestore();
      // One token can copy each of the 600 open formatting elements one more time.
      expect(count).toBeGreaterThanOrEqual(maxParsedElements);
      expect(count).toBeLessThanOrEqual(maxParsedElements + 600);
    },
    60_000,
  );

  it("stops the parser after the token that reaches the budget of elements plus attributes", () => {
    const created = vi.spyOn(defaultTreeAdapter, "createElement");
    const attributes = Arr.join(
      Arr.makeBy(999, (index) => ` c${index}`),
      "",
    );
    parseDocument(`<p><b${attributes}>${repeat("<p>x", 2_000)}`);
    const units = Arr.reduce(
      created.mock.calls,
      0,
      (total, [, , attrs]) => total + 1 + attrs.length,
    );
    created.mockRestore();
    expect(units).toBeGreaterThanOrEqual(maxParsedUnits);
    expect(units).toBeLessThanOrEqual(maxParsedUnits + 2 * 1_000);
  }, 60_000);

  it("stops the parser of a document at the element budget", () => {
    const copies = find(parseDocument(reopened(600)), "b").length;
    expect(copies).toBeLessThanOrEqual(maxParsedElements);
    expect(copies).toBeGreaterThan(maxParsedElements - 2 * 600);
  }, 60_000);

  it("stops the parser at the budget of elements plus attributes, and shares the attributes", () => {
    const attributes = Arr.join(
      Arr.makeBy(999, (index) => ` a${index}`),
      "",
    );
    const copies = find(parseDocument(`<p><b${attributes}>${repeat("<p>x", 2_000)}`), "b");
    expect(copies.length * 1_000).toBeLessThanOrEqual(maxParsedUnits);
    expect(copies.length * 1_000).toBeGreaterThan(maxParsedUnits - 2 * 1_000);
    const [first, second] = copies;
    expect(first?.attributes).toHaveLength(999);
    expect(first?.attributes).toBe(second?.attributes);
  }, 60_000);

  it("stops the parser of a fragment at the element budget", () => {
    const copies = find(parseFragment(reopened(600)), "b").length;
    expect(copies).toBeLessThanOrEqual(maxParsedElements);
    expect(copies).toBeGreaterThan(maxParsedElements - 2 * 600);
  }, 60_000);
});

describe("the shared tree of a page", () => {
  it("parses the same page text one time and gives each caller the same tree", () => {
    const html = `<html><body>${Str.repeat("<p><a href=/x>x</a></p>", 3)}</body></html>`;
    const first = parseDocument(html);
    // A copy of the text with the same content, as a second fetch of the page gives.
    const again = parseDocument(`${Str.slice(html, 0, 6)}${Str.slice(html, 6)}`);
    expect(again).toBe(first);
    expect(parseDocument("<p>other</p>")).not.toBe(first);
  });

  it("keeps recent pages cached when another page is parsed in between, with LRU and char-budget eviction", () => {
    const pages = Arr.makeBy(9, (index) => `<html><body><h1>Page ${index}</h1></body></html>`);
    const parsed = Arr.map(pages.slice(0, 8), (page) => parseDocument(page));
    // Touch page 0 so page 1 becomes the least recently used entry.
    expect(parseDocument(pages[0]!)).toBe(parsed[0]);
    parseDocument(pages[8]!);
    expect(parseDocument(pages[0]!)).toBe(parsed[0]);
    expect(parseDocument(pages[1]!)).not.toBe(parsed[1]);

    // Three 3M-char documents exceed the 8M-char budget even below 8 entries.
    const big = Arr.makeBy(3, (index) => `<!-- ${index}${Str.repeat("x", 3_000_000)} -->`);
    const big0 = parseDocument(big[0]!);
    const big1 = parseDocument(big[1]!);
    const big2 = parseDocument(big[2]!);
    expect(parseDocument(big[1]!)).toBe(big1);
    expect(parseDocument(big[2]!)).toBe(big2);
    expect(parseDocument(big[0]!)).not.toBe(big0);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("deep-freezes cached trees under NODE_ENV=test so mutating a shared tree fails, and skips freezing in production", () => {
    const html =
      '<!-- note --><html><body><a href="/x" data-k="v"><span>hi</span></a></body></html>';
    const doc = parseDocument(html);
    expect(Object.isFrozen(doc)).toBe(true);
    const comment = doc[0];
    expect(comment !== undefined && typeof comment !== "string" && Object.isFrozen(comment)).toBe(
      true,
    );
    const [link] = find(doc, "a");
    expect(link).toBeDefined();
    expect(Object.isFrozen(link)).toBe(true);
    expect(Object.isFrozen(link?.attributes)).toBe(true);
    expect(Object.isFrozen(link?.attributes[0])).toBe(true);
    expect(Object.isFrozen(link?.children)).toBe(true);
    expect(Object.isFrozen(link?.children[0])).toBe(true);
    expect(() => {
      Object.assign(link ?? {}, { tag: "div" });
    }).toThrow(TypeError);
    expect(() => {
      Array.prototype.push.call(link?.children, "x");
    }).toThrow(TypeError);
    expect(Reflect.set(doc, "length", 0)).toBe(false);
    expect(Reflect.set(link?.attributes[0] ?? [], 1, "/mutated")).toBe(false);

    vi.stubEnv("NODE_ENV", "production");
    const prodFromTest = parseDocument(html);
    expect(Object.isFrozen(prodFromTest)).toBe(false);
    expect(prodFromTest).not.toBe(doc);

    const sameHtml = '<html><body><a href="/same">same</a></body></html>';
    const prodFirst = parseDocument(sameHtml);
    expect(Object.isFrozen(prodFirst)).toBe(false);

    vi.stubEnv("NODE_ENV", "test");
    const testAfterProd = parseDocument(sameHtml);
    expect(Object.isFrozen(testAfterProd)).toBe(true);
    expect(testAfterProd).not.toBe(prodFirst);
    const [testLink] = find(testAfterProd, "a");
    expect(Reflect.set(testLink?.attributes[0] ?? [], 1, "/mutated")).toBe(false);
  });

  it("gives the same matches for each selector on one tree", () => {
    const document = parseDocument("<div><a href=/a>a</a><p><a href=/b>b</a></p></div>");
    expect(Arr.map(find(document, "a"), (element) => element.attributes)).toEqual([
      [["href", "/a"]],
      [["href", "/b"]],
    ]);
    expect(Arr.map(find(document, "p a"), (element) => element.attributes)).toEqual([
      [["href", "/b"]],
    ]);
    expect(find(document, "a")).toEqual(find(document, "div a"));
  });
});

describe("parseFragment", () => {
  it.each([
    ["inserts no html, head or body element", "text before <p>x</p>", "text before <p>x</p>"],
    ["closes a p at the next p", "<p>one<p>two", "<p>one</p><p>two</p>"],
    [
      "closes a list item for the next list item",
      "<ul><li>a<li>b</ul>",
      "<ul><li>a</li><li>b</li></ul>",
    ],
    [
      "closes the inner element at a misnested end tag",
      "<div><span>a</div>b</span>",
      "<div><span>a</span></div>b",
    ],
    ["drops a form inside a form", "<form id=a><form id=b></form></form>", `<form id="a"></form>`],
    [
      "lowercases names and keeps the first of duplicate attributes",
      `<INPUT TYPE="Search" name=a NAME=b>`,
      `<input type="Search" name="a">`,
    ],
    [
      "decodes character references, also a legacy one without a semicolon",
      "<a>&amp; &copy; &#39; &unknown; &amp</a>",
      "<a>&amp; © ' &amp;unknown; &amp;</a>",
    ],
    [
      "reads title and textarea content as text",
      "<title>a<b>c</b></title><textarea><i>x</i></textarea>",
      "<title>a&lt;b&gt;c&lt;/b&gt;</title><textarea>&lt;i&gt;x&lt;/i&gt;</textarea>",
    ],
    [
      "keeps a whitespace-only text node",
      "<div>\n  <p> a </p>\n</div>",
      "<div>\n  <p> a </p>\n</div>",
    ],
    [
      "gives a boolean attribute an empty value",
      "<form toolautosubmit>",
      `<form toolautosubmit=""></form>`,
    ],
    [
      "gives a void element no children",
      "<div><link>x<b>y</b></link></div>",
      "<div><link>x<b>y</b></div>",
    ],
    ["ignores an unknown end tag", "<p>a</p></floki><p>b</p>", "<p>a</p><p>b</p>"],
    ["gives an empty script no child", "<script></script>", "<script></script>"],
    [
      "puts the template content in the children of the template",
      "<template><p>t</p></template>",
      "<template><p>t</p></template>",
    ],
    [
      "lowercases SVG names and keeps the attribute prefix",
      "<svg viewBox='0 0 1 1'><foreignObject/><use xlink:href='#a'/></svg>",
      `<svg viewbox="0 0 1 1"><foreignobject></foreignobject><use xlink:href="#a"></use></svg>`,
    ],
  ])("%s", (_name, html, expected) => {
    expect(fragment(html)).toBe(expected);
  });

  it("gives an empty script element an empty list of children", () => {
    expect(parseFragment("<script></script>")).toEqual([
      { kind: "element", tag: "script", attributes: [], children: [] },
    ]);
  });
});

describe("rawHtml", () => {
  it("escapes text and attribute values, and keeps raw text elements as they are", () => {
    const nbsp = String.fromCharCode(0xa0);
    expect(
      rawHtml([
        {
          kind: "element",
          tag: "p",
          attributes: [["title", `a"<>&${nbsp}`]],
          children: [`1 < 2 & 3 > 2${nbsp}`],
        },
        { kind: "element", tag: "script", attributes: [], children: ["a < b && c"] },
        { kind: "comment", text: " c " },
      ]),
    ).toBe(
      `<p title="a&quot;&lt;&gt;&amp;&nbsp;">1 &lt; 2 &amp; 3 &gt; 2&nbsp;</p>` +
        "<script>a < b && c</script><!-- c -->",
    );
  });
});

describe("text", () => {
  it("skips scripts and comments, keeps styles and turns br into a newline", () => {
    expect(
      text(
        parseFragment(
          "<button>Buy <span>now</span><!-- x --><script>x</script><style>.a{}</style></button>",
        ),
      ),
    ).toBe("Buy now.a{}");
    expect(text(parseFragment("<p>a<br>b<br/>c</p>"))).toBe("a\nb\nc");
  });

  it("keeps whitespace as it is and decodes character references", () => {
    expect(text(parseFragment("<p> a &amp;\n <b>b</b> </p>"))).toBe(" a &\n b ");
  });

  it("reads scripts, inputs and a separator when the options ask for them", () => {
    const nodes = parseFragment("<p>a<script>s</script><input value=v><textarea>t</textarea></p>");
    // As in `Floki.DeepText`, the separator goes only before a text node, and a textarea gives its value attribute.
    expect(text(nodes, { js: true, includeInputs: true, sep: "|" })).toBe("a|sv");
    expect(text(parseFragment("<p>a<style>s</style></p>"), { style: false })).toBe("a");
  });
});

describe("find", () => {
  it("includes the root itself and returns matches in document order", () => {
    const [root] = parseFragment(
      "<fieldset><legend>x</legend><div><legend>y</legend></div></fieldset>",
    );
    expect(root === undefined ? 0 : find(root, "fieldset, legend").length).toBe(3);
    const doc = parseFragment(
      "<textarea name=1></textarea><input name=2><select name=3></select><input name=4>",
    );
    expect(attribute(find(doc, "input, select, textarea"), "name")).toEqual(["1", "2", "3", "4"]);
  });

  it("matches only later siblings for a general sibling combinator", () => {
    const doc = parseFragment("<a></a><div><b id=1></b></div><b id=2></b>");
    expect(attribute(find(doc, "a ~ b"), "id")).toEqual(["2"]);
  });

  it("uses CSS semantics for a child combinator with a nested combinator", () => {
    const doc = parseFragment("<div><p><span id=1></span></p></div><p><span id=2></span></p>");
    expect(attribute(find(doc, "div > p span"), "id")).toEqual(["1"]);
  });

  it("finds elements in the content of a template", () => {
    expect(find(parseDocument("<template><form></form></template>"), "form").length).toBe(1);
  });
});

describe("filterOut", () => {
  it("removes matching elements with their subtrees", () => {
    const doc = parseFragment("<p>a<script>x</script><span hidden>b</span>c</p>");
    expect(text(filterOut(doc, "template, script, style, noscript, [hidden]"))).toBe("ac");
  });

  it("gives an empty list for one element that matches", () => {
    const [root] = parseFragment("<p hidden>a</p>");
    expect(root === undefined ? ["missing"] : filterOut(root, "[hidden]")).toEqual([]);
  });
});

describe("traverseAndUpdate", () => {
  it("calls the function after the children and removes an element for undefined", () => {
    const visited: Array<string> = [];
    const updated = traverseAndUpdate(
      parseFragment("<div><p>a<i>b</i></p><b>c</b></div>"),
      (element) => {
        visited.push(element.tag);
        return element.tag === "i" ? undefined : element;
      },
    );
    expect(visited).toEqual(["i", "p", "b", "div"]);
    expect(rawHtml(updated)).toBe("<div><p>a</p><b>c</b></div>");
  });
});

describe("children", () => {
  it("returns the text, comment and element children", () => {
    const [root] = parseFragment("<p>a<!--c--><b>b</b></p>");
    expect(
      root === undefined || typeof root === "string" || root.kind !== "element"
        ? []
        : children(root),
    ).toEqual([
      "a",
      { kind: "comment", text: "c" },
      { kind: "element", tag: "b", attributes: [], children: ["b"] },
    ]);
  });
});

describe("compileSelector", () => {
  // Every selector literal of the Elixir checkers (lib/isagentready/scanning and lib/isagentready/tools).
  const selectors = [
    "form",
    "input",
    "input, select, textarea",
    "[role='search'] input",
    "input[type='search']",
    "button, input[type='submit'], a[role='button']",
    "select",
    "fieldset",
    "legend",
    "label[for='q']",
    "a[href]",
    "head title",
    "head link[href]",
    "html[lang]",
    "h1",
    "h1, h2, h3, h4, h5, h6",
    "h2, h3, h4, h5, h6, summary, button, dt",
    "pre, code, kbd, samp",
    "section, article, aside, main, body",
    "input, button, a[href], form[action]",
    "form, input, select, textarea",
    "a[href], link[href]",
    "a, link",
    "[itemtype]",
    "[inert]",
    "meta",
    `meta[property="og:type"]`,
    `time[itemprop~="datePublished"][datetime]`,
    "article",
    "p",
    "div",
    "template, script, style, noscript, [hidden]",
    "html",
    "code",
  ];

  it.each(selectors)("compiles %s", (selector) => {
    expect(compileSelector(selector).ok).toBe(true);
  });

  it("rejects the selectors that make Floki raise", () => {
    expect(compileSelector(":not").ok).toBe(false);
    expect(compileSelector("a]").ok).toBe(false);
  });
});

describe("deep nesting", () => {
  const depth = 50_000;

  /** The first child element with this tag, or `undefined`. */
  const child = (nodes: ReadonlyArray<HtmlNode>, tag: string): HtmlElement | undefined =>
    Option.getOrUndefined(
      Arr.findFirst(nodes, (node): node is HtmlElement => isElement(node) && node.tag === tag),
    );

  /** The length of the chain of first `div` children, counted with a loop. */
  const chainDepth = (nodes: ReadonlyArray<HtmlNode>): number => {
    let count = 0;
    let next = child(nodes, "div");
    while (next !== undefined) {
      count += 1;
      next = child(next.children, "div");
    }
    return count;
  };

  // The chain stops at the depth limit: html and body take two levels of a document. Every
  // div stays in the tree; the deeper ones follow the div at the limit as siblings.
  it("copies a document with unclosed elements without a stack overflow", () => {
    const document = parseDocument(`${Str.repeat("<div>", depth)}x`);
    const body = child(child(document, "html")?.children ?? [], "body");
    expect(chainDepth(body?.children ?? [])).toBe(maxTreeDepth - 2);
    expect(find(document, "div")).toHaveLength(depth);
  });

  it("copies a deep fragment without a stack overflow", () => {
    const fragment = parseFragment(`${Str.repeat("<div>", depth)}x`);
    expect(chainDepth(fragment)).toBe(maxTreeDepth);
    expect(find(fragment, "div")).toHaveLength(depth);
  });
});

describe("titleText", () => {
  it("decodes the character references of raw title content and reads no tags", () => {
    expect(titleText("Homes &amp; Apartments &#8211; Rent")).toBe("Homes & Apartments \u2013 Rent");
    expect(titleText("A <b>bold</b> title")).toBe("A <b>bold</b> title");
    expect(titleText("Plain title")).toBe("Plain title");
    expect(titleText("Broken </title> content")).toBe("Broken </title> content");
  });
});
