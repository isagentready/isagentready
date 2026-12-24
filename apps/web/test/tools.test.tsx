/**
 * The free tool pages with local data only: the bounds for site text, the
 * result views with a hostile site, the copy of each failure and the server
 * side of a posted form.
 */
import { prepaidToolQuota } from "@isagentready/tools/quota";
import { testPastedRobots } from "@isagentready/tools/robots-tester";
import { validatePastedInput } from "@isagentready/tools/structured-data-validator";
import type { LlmsDraft, ToolFailure } from "@isagentready/tools/wire";
import * as Effect from "effect/Effect";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  llmsNotice,
  rateLimitMessage,
  robotsNotice,
  structuredDataNotice,
} from "../src/pages/tools/copy.ts";
import {
  boundedList,
  displayText,
  inputHost,
  maxInlineLength,
  scanDomainOf,
} from "../src/pages/tools/display.ts";
import { downloadHref, ExistingLlmsTxt, LlmsOutput } from "../src/pages/tools/llms-page.tsx";
import { RobotsResult } from "../src/pages/tools/robots-page.tsx";
import { postedView, webMcpAuditRedirect } from "../src/pages/tools/route-data.ts";
import { llmsFields, toolCall } from "../src/pages/tools/tool-call.ts";
import { defaultShellConfig } from "../src/shell/context.ts";
import { StructuredDataResult } from "../src/pages/tools/structured-data-page.tsx";
import { resultAfter } from "../src/pages/tools/result-after.ts";
import { llmsFieldLimits, type StructuredDataView } from "../src/pages/tools/view.ts";
import { fieldLimits } from "@isagentready/tools/llms-txt-generator";
import {
  readToolForm,
  runToolForm,
  sameOrigin,
  servesTools,
  sessionCookieHeader,
  sessionFromCookie,
} from "../src/server/tools.ts";

const caller = { sessionId: null, clientIp: "198.51.100.1" };
const rtl = String.fromCodePoint(0x20_2e);
const bell = String.fromCodePoint(7);
const long = "a".repeat(20_000);

type Node = DefaultTreeAdapterMap["childNode"];

const walk = (nodes: ReadonlyArray<Node>, visit: (node: Node) => void): void => {
  for (const node of nodes) {
    visit(node);
    if ("childNodes" in node) {
      walk(node.childNodes, visit);
    }
  }
};

/** The facts of rendered HTML that a hostile site must not change. */
const inspect = (html: string) => {
  const tags: Array<string> = [];
  const attributes: Array<readonly [string, string]> = [];
  const texts: Array<string> = [];
  walk(parseFragment(html).childNodes, (node) => {
    if ("tagName" in node) {
      tags.push(node.tagName);
      for (const attribute of node.attrs) {
        attributes.push([attribute.name, attribute.value]);
      }
    }
    if (node.nodeName === "#text" && "value" in node) {
      texts.push(node.value);
    }
  });
  return { tags, attributes, texts };
};

const expectInert = (html: string, maxText: number): void => {
  const { tags, attributes, texts } = inspect(html);
  expect(tags).not.toContain("script");
  expect(tags).not.toContain("img");
  expect(attributes.filter(([name]) => name.startsWith("on"))).toEqual([]);
  expect(
    attributes.filter(
      ([name, value]) => (name === "href" || name === "src") && /^\s*javascript:/i.test(value),
    ),
  ).toEqual([]);
  const joined = texts.join("");
  expect(joined).not.toContain(rtl);
  expect(joined).not.toContain(bell);
  expect(Math.max(...texts.map((text) => Array.from(text).length))).toBeLessThanOrEqual(maxText);
};

describe("displayText", () => {
  it("replaces control and direction characters and bounds the length", () => {
    expect(displayText(`a${bell}b${rtl}c\td\ne`)).toBe("a�b�c\td\ne");
    expect(displayText(long)).toBe(`${"a".repeat(maxInlineLength)}…`);
    // A cut never splits a surrogate pair.
    expect(displayText("😀".repeat(400)).startsWith("😀".repeat(300))).toBe(true);
  });

  it("bounds a list and counts the rest", () => {
    expect(boundedList([1, 2, 3], 2)).toEqual({ shown: [1, 2], hidden: 1 });
    expect(boundedList([1], 2)).toEqual({ shown: [1], hidden: 0 });
  });

  it("names the host of the input, as `Target.parse/1` does", () => {
    expect(inputHost("Example.COM/path")).toBe("example.com");
    expect(inputHost(" https://www.example.com:8443/x ")).toBe("www.example.com");
    // `URI.parse/1` keeps an internationalized name; `new URL` gives punycode.
    expect(inputHost("bücher.invalid")).toBe("bücher.invalid");
    expect(inputHost("ΟΣ-1.gr")).toBe("οσ-1.gr");
    expect(inputHost("https://user:pw@Shop.Example?q=1")).toBe("shop.example");
  });

  it("names the domain that the scan API scans, without each leading `www.` label", () => {
    expect(scanDomainOf("https://www.www.example.org/", "www.www.example.org")).toBe("example.org");
    expect(scanDomainOf("https://[2001:db8::1]/", "WWW.www.Example.org")).toBe("example.org");
    // The lower case of the scan API (`String.downcase/1`).
    expect(scanDomainOf("https://[2001:db8::1]/", "WWW.ΟΣ-1.gr")).toBe("οσ-1.gr");
    expect(scanDomainOf("https://www.example.org/x", "example.org")).toBe("example.org");
  });

  it("gives no domain when the scan API refuses both hosts", () => {
    expect(scanDomainOf("https://www.www.com/", "www.www.com")).toBeNull();
    expect(scanDomainOf("https://[2001:db8::1]/", "www.www.www.")).toBeNull();
  });

  it("skips a final URL that the scan API refuses", () => {
    expect(scanDomainOf("https://www.www.192.0.2.1/", "example.org")).toBe("example.org");
    expect(scanDomainOf("https://a..example.org/", "example.org")).toBe("example.org");
  });
});

describe("the result views with a hostile site", () => {
  it("show robots.txt rules as bounded text", async () => {
    const body = [
      "User-agent: GPTBot",
      "Disallow: /<script>alert(1)</script>",
      `Disallow: /${long}`,
      `Allow: /${rtl}evil${bell}`,
      "",
      "User-agent: *",
      "Disallow: /",
    ].join("\n");
    const result = await Effect.runPromise(
      testPastedRobots({ caller, body, path: `/<script>alert(1)</script>${long}` }).pipe(
        Effect.provide(prepaidToolQuota),
      ),
    );
    const html = renderToString(<RobotsResult result={result} />);
    expectInert(html, maxInlineLength + 200);
    expect(html).toContain("&lt;script&gt;");
  });

  it("show JSON-LD values as bounded text and bound the lists", async () => {
    const blocks = [
      `{"@context":"https://schema.org","@type":"Organization","@id":"javascript:alert(2)","name":"<script>alert(3)</script>${rtl}gnp.exe","url":"javascript:alert(4)"}`,
      `{"@context":"https://schema.org","@type":["</script><img src=x onerror=alert(5)>","${long}"]}`,
      `{"@context":"https://schema.org","@type":"Product"${bell}}`,
      ...Array.from({ length: 150 }, () => '{"@context":"https://schema.org","@type":"Thing"}'),
    ];
    const html = blocks
      .map(
        (block) => `<script type="application/ld+json">${block.replaceAll("</", "<\\/")}</script>`,
      )
      .join("");
    const check = await Effect.runPromise(
      validatePastedInput({ caller, body: html }).pipe(Effect.provide(prepaidToolQuota)),
    );
    const rendered = renderToString(
      <StructuredDataResult check={{ ...check, url: `https://hostile.example/${rtl}${long}` }} />,
    );
    expectInert(rendered, maxInlineLength + 200);
    expect(rendered).toContain("&lt;/script&gt;&lt;img");
    expect(rendered).toContain("javascript:alert(2)");
    expect(rendered.match(/id="schema-block-/g)).toHaveLength(100);
    expect(rendered).toContain("53 more items are not shown.");
  });

  it("show an existing llms.txt and the draft text as text", () => {
    const draft: LlmsDraft = {
      baseUrl: "https://hostile.example/",
      fields: { name: "x", summary: "", details: "", sections: "" },
      sitemapUrl: `javascript:alert(7)${rtl}`,
      linkCount: 1,
      existing: {
        url: `https://hostile.example/llms.txt${rtl}`,
        body: `# <script>alert(8)</script>${bell}\n\n- [x](javascript:alert(9))`,
        valid: false,
      },
    };
    const html = renderToString(
      <ExistingLlmsTxt source={{ domain: "hostile.example", host: "hostile.example", draft }} />,
    );
    expectInert(html, 64 * 1024);
    expect(html).toContain("&lt;script&gt;alert(8)");
    const output = renderToString(
      <LlmsOutput output={"# <img src=x onerror=alert(10)>\n"} host={`evil${rtl}.example`} />,
    );
    expectInert(output, 1_000);
    // The two files of the page have their own usage ids, so their copies stay apart.
    expect(html).toContain('data-copy-snippet="llms-existing"');
    expect(output).toContain('data-copy-snippet="llms-generated"');
  });

  it("download only a data URL of the text", () => {
    expect(downloadHref("# A (b)\n")).toBe("data:text/plain;charset=utf-8,%23%20A%20%28b%29%0A");
  });
});

describe("the copy of each failure", () => {
  it("gives the rate limit in whole minutes, at least one", () => {
    expect(rateLimitMessage(30)).toContain("1 minute.");
    expect(rateLimitMessage(3_599)).toContain("59 minutes.");
  });

  it("places each failure as the LiveView did", () => {
    expect(robotsNotice({ _tag: "InvalidTarget" }, "fetch", "x")).toEqual({
      placement: "form",
      text: "Enter a public domain, such as example.com.",
    });
    expect(robotsNotice({ _tag: "ToolTimeout" }, "paste", "")).toMatchObject({ placement: "form" });
    expect(robotsNotice({ _tag: "ToolTimeout" }, "fetch", "")).toMatchObject({
      placement: "callout",
    });
    expect(
      robotsNotice({ _tag: "RobotsServerError", status: 503 }, "fetch", "Example.com"),
    ).toEqual({
      placement: "callout",
      text: "example.com returned HTTP 503 for robots.txt. Crawlers treat a server error as a full block until the file loads again.",
    });
    expect(robotsNotice({ _tag: "InputTooLarge", maxBytes: 65_536 }, "paste", "").text).toBe(
      "Paste at most 64 KB of robots.txt text.",
    );
    expect(llmsNotice({ _tag: "ToolTimeout" }, "example.com").text).toBe(
      "example.com took too long to respond. Please try again later.",
    );
    expect(structuredDataNotice({ _tag: "Unreachable" }, "fetch", "example.com/p").text).toBe(
      "We could not reach example.com. Check the URL and try again.",
    );
    expect(structuredDataNotice({ _tag: "ToolsBusy" }, "fetch", "")).toEqual({
      placement: "callout",
      text: "The free tools are busy. Please try again in a minute.",
    });
    // A crash of the runner shows the text of the `{:exit, _}` branch of the LiveView.
    expect(robotsNotice({ _tag: "RunFailed" }, "fetch", "example.com")).toEqual({
      placement: "callout",
      text: "The robots.txt request failed. Please try again.",
    });
    expect(llmsNotice({ _tag: "RunFailed" }, "example.com").text).toBe(
      "The request failed. Please try again.",
    );
    expect(structuredDataNotice({ _tag: "RequestFailed" }, "fetch", "").text).toBe(
      "The request failed. Please try again.",
    );
  });

  it("keeps the field limits of the generator", () => {
    expect(llmsFieldLimits).toEqual(fieldLimits);
  });
});

describe("a posted form on the server", () => {
  const post = (body: string, headers: Record<string, string> = {}): Request =>
    new Request("https://isagentready.com/en/tools/robots-txt-tester", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body,
    });

  it("reads an URL-encoded body up to the limit", async () => {
    expect((await readToolForm(post("fetch%5Burl%5D=example.com")))?.get("fetch[url]")).toBe(
      "example.com",
    );
    expect(await readToolForm(post("a=".padEnd(2_000, "b")), 1_000)).toBeNull();
    expect(await readToolForm(post("a=b", { "content-type": "text/plain" }))).toBeNull();
  });

  it("refuses a post from another origin", () => {
    expect(sameOrigin(post(""))).toBe(true);
    expect(sameOrigin(post("", { origin: "https://isagentready.com" }))).toBe(true);
    expect(sameOrigin(post("", { origin: "https://evil.example" }))).toBe(false);
    expect(sameOrigin(post("", { origin: "null" }))).toBe(false);
  });

  it("reads only a UUID session from the cookie", () => {
    const id = "0b6f2c1e-6a1d-4c3e-9f7a-2b1c3d4e5f60";
    expect(sessionFromCookie(`a=b; iar_session=${id}`)).toBe(id);
    expect(sessionFromCookie("iar_session=tools:1.2.3.4")).toBeNull();
    expect(sessionCookieHeader(id, true)).toBe(
      `iar_session=${id}; Path=/; HttpOnly; SameSite=Lax; Secure`,
    );
  });

  it("sends the visitor to the API and decodes the reply", async () => {
    const calls: Array<{
      readonly url: string;
      readonly headers: Headers;
      readonly body: unknown;
    }> = [];
    const api = {
      fetch: async (request: Request): Promise<Response> => {
        calls.push({ url: request.url, headers: request.headers, body: await request.json() });
        return Response.json(
          { _tag: "Failed", failure: { _tag: "ToolRateLimited", retryAfterSeconds: 90 } },
          { status: 429 },
        );
      },
    };
    const form = new URLSearchParams({
      _action: "fetch",
      "fetch[url]": "example.com",
      "fetch[path]": "/a",
    });
    const view = await runToolForm(
      api,
      "robots",
      form,
      { ip: "203.0.113.9", sessionId: "s" },
      "Pages",
    );
    expect(view).toMatchObject({
      kind: "robots",
      reply: { _tag: "Failed", failure: { _tag: "ToolRateLimited", retryAfterSeconds: 90 } },
    });
    expect(calls[0]?.url).toBe("https://api.internal/internal/tools/robots-txt-tester/fetch");
    expect(calls[0]?.headers.get("cf-connecting-ip")).toBe("203.0.113.9");
    expect(calls[0]?.headers.get("x-tool-session-token")).toBe("s");
    // The platform does not redact the earlier name.
    expect(calls[0]?.headers.has("x-tool-session")).toBe(false);
    expect(calls[0]?.body).toEqual({ url: "example.com", path: "/a" });
  });

  it("gives a failed request for a reply that is not of the wire format", async () => {
    const api = { fetch: async (): Promise<Response> => Response.json({ html: "<b>x</b>" }) };
    const form = new URLSearchParams({ _action: "paste", "paste[body]": "{}" });
    const view = await runToolForm(
      api,
      "structured-data",
      form,
      { ip: "1", sessionId: null },
      "Pages",
    );
    expect(view.reply).toEqual({ _tag: "RequestFailed" });
  });

  it("renders the llms.txt fields of an update without a request", async () => {
    const api = { fetch: async (): Promise<Response> => Response.error() };
    const form = new URLSearchParams({
      _action: "update",
      "llms[name]": "Shop",
      "llms[summary]": "Hi",
    });
    const view = await runToolForm(api, "llms", form, { ip: "1", sessionId: null }, "Pages");
    expect(view).toMatchObject({ kind: "llms", reply: null, output: "# Shop\n\n> Hi\n" });
  });

  it("replaces the unsafe characters of a draft before the fields show it", async () => {
    const api = {
      fetch: async (): Promise<Response> =>
        Response.json({
          _tag: "Completed",
          result: {
            baseUrl: "https://example.com/",
            fields: { name: `Shop${rtl}`, summary: "", details: "", sections: "" },
            sitemapUrl: null,
            linkCount: 0,
            existing: null,
          },
        }),
    };
    const form = new URLSearchParams({ _action: "fetch", "fetch[url]": "example.com" });
    const view = await runToolForm(api, "llms", form, { ip: "1", sessionId: null }, "Pages");
    expect(view).toMatchObject({ input: { fields: { name: "Shop�" } }, output: "# Shop�\n" });
  });
});

describe("the data of a tool route", () => {
  const robots = {
    kind: "robots",
    input: { action: "fetch", url: "example.com", path: "", body: "" },
    reply: { _tag: "RequestFailed" },
  } as const;

  it("reads the view of a post from the server context", () => {
    expect(postedView({ serverContext: { tool: robots } }, "robots")).toBe(robots);
    expect(postedView({ serverContext: { tool: robots } }, "llms")).toBeNull();
    expect(postedView({ serverContext: undefined }, "robots")).toBeNull();
    expect(postedView({}, "robots")).toBeNull();
  });

  it("sends a WebMCP Audit visitor to the same tool on IsAgentReady", () => {
    const context = (siteKey: "isagentready" | "webmcpaudit") => ({
      locale: "nl" as const,
      shell: { ...defaultShellConfig, siteKey },
    });
    expect(webMcpAuditRedirect(context("isagentready"), "/tools")).toBeNull();
    expect(webMcpAuditRedirect(context("webmcpaudit"), "/tools/llms-txt-generator")).toMatchObject({
      options: { href: "https://isagentready.com/nl/tools/llms-txt-generator", statusCode: 302 },
    });
  });
});

describe("the validators of the server functions", () => {
  it("refuse a call with many small fields or too many characters", () => {
    const pairs = (count: number, size: number) =>
      Array.from({ length: count }, () => ["a", "b".repeat(size)]);
    expect(toolCall({ kind: "robots", locale: "en", fields: pairs(4, 10) })).not.toBeNull();
    expect(toolCall({ kind: "robots", locale: "en", fields: pairs(150_000, 0) })).toBeNull();
    expect(toolCall({ kind: "robots", locale: "en", fields: pairs(2, 600_000) })).toBeNull();
    expect(toolCall({ kind: "other", locale: "en", fields: [] })).toBeNull();
  });

  it("cut each llms.txt field at its limit before a pass over the text", () => {
    const fields = llmsFields({ name: "😀".repeat(5_000_000), summary: 3, sections: "x" });
    expect(Array.from(fields.name)).toHaveLength(200);
    expect(fields).toMatchObject({ summary: "", details: "", sections: "x" });
  });
});

describe("the site of a posted form", () => {
  it("runs a tool only on IsAgentReady: WebMCP Audit redirects first", () => {
    expect(servesTools(new Request("https://isagentready.com/en/tools"))).toBe(true);
    expect(servesTools(new Request("https://www.isagentready.com/en/tools"))).toBe(true);
    expect(servesTools(new Request("https://webmcpaudit.com/en/tools/robots-txt-tester"))).toBe(
      false,
    );
  });
});

describe("the result after a refused submit", () => {
  const completed = {
    kind: "structured-data",
    input: { action: "paste", url: "", body: "{}" },
    reply: {
      _tag: "Completed",
      result: { url: null, report: { blocks: [], types: [], issueCount: 0 } },
    },
  } as const;
  const failedWith = (failure: ToolFailure): StructuredDataView => ({
    kind: "structured-data",
    input: { action: "fetch", url: "x", body: "" },
    reply: { _tag: "Failed", failure },
  });

  it("keeps the last result when the input or the quota refuses the submit, as Phoenix did", () => {
    expect(resultAfter(completed, failedWith({ _tag: "InvalidTarget" }))).toBe(completed);
    expect(
      resultAfter(completed, failedWith({ _tag: "ToolRateLimited", retryAfterSeconds: 60 })),
    ).toBe(completed);
    expect(resultAfter(completed, failedWith({ _tag: "EmptyInput" }))).toBe(completed);
  });

  it("drops the last result when a run started or completed", () => {
    expect(resultAfter(completed, failedWith({ _tag: "Unreachable" }))).toBeNull();
    const next = { ...completed, input: { ...completed.input, body: "[]" } };
    expect(resultAfter(completed, next)).toBe(next);
    expect(resultAfter(null, failedWith({ _tag: "InvalidTarget" }))).toBeNull();
  });
});
