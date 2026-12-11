/**
 * The server (workerd) and the browser (Chromium) render the same company badge for a domain.
 * Their URL parsers differ: Chromium accepts a space in a host and decodes `%3A` in an IPv6
 * literal, and workerd refuses both hosts. When the badge read the parser of its runtime, the
 * server rendered no favicon image and the browser did, and React failed the hydration of the
 * page (error 418). Node uses the parser of workerd (Ada), so the test renders on Node for the
 * server and in Chromium for the browser.
 */
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { build, type Rolldown } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { CompanyBadge } from "../src/atoms/company-badge.tsx";

const entry = path.join(import.meta.dirname, "fixtures/bundle/company-badge-markup.ts");

const urls = [
  "example.com",
  "https://www.example.com/path",
  "not a url",
  "not%20a%20url",
  "exa mple.example",
  "a<b.example",
  "[%3A%3A1]",
  "https://[%3A%3A1]/",
  "https://[::1]/",
  "site。example",
  "8.8.8.8",
  "shop.xn--vermgensberater-ctb",
  "https://Bücher.example:8443/x",
];

/** The domain that the badge gives to the favicon proxy, or `undefined` without an image. */
const badgeDomain = (url: string): string | undefined =>
  /data-domain="([^"]*)"/.exec(renderToStaticMarkup(<CompanyBadge url={url} name="Site" />))?.[1];

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

/** The browser bundle of the fixture, as one script. */
const bundle = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    // The test process runs with `NODE_ENV=test`, which selects the JSX runtime of development.
    oxc: { jsx: { runtime: "automatic", development: false } },
    build: {
      write: false,
      minify: false,
      rollupOptions: { input: entry, output: { format: "iife" } },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "chunk" ? file.code : ""))
    .join("\n");
};

describe("the company badge", () => {
  let script = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    script = await bundle();
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  it("has the same markup in Chromium as on the server", async () => {
    const page = await (browser ?? (await chromium.launch())).newPage();
    await page.addScriptTag({ content: script });
    const inBrowser: unknown = await page.evaluate(
      `${JSON.stringify(urls)}.map((url) => globalThis.companyBadgeMarkup(url))`,
    );
    expect(inBrowser).toEqual(
      urls.map((url) => renderToStaticMarkup(<CompanyBadge url={url} name="Site" />)),
    );
    await page.close();
  });

  it("keeps the favicon of each scan target, and drops a host that the runtimes parse differently", () => {
    expect(badgeDomain("https://www.example.com/path")).toBe("example.com");
    expect(badgeDomain("8.8.8.8")).toBe("8.8.8.8");
    expect(badgeDomain("shop.xn--vermgensberater-ctb")).toBe("shop.xn--vermgensberater-ctb");
    expect(badgeDomain("https://Bücher.example:8443/x")).toBe("xn--bcher-kva.example");
    expect(badgeDomain("not a url")).toBeUndefined();
    expect(badgeDomain("[%3A%3A1]")).toBeUndefined();
  });
});
