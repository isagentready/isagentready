/**
 * The breadcrumb pill of a scan page holds a domain that a person typed. The domain truncates, so
 * the score chip and the link back to the top stay whole, and the pill stays inside a phone.
 */
import { chromium, type Browser } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { AppNav } from "../src/layout/app-nav.tsx";
import { buildCss, siteStylesheetEntry } from "./build-css.ts";

const longDomain = "documentation-and-developer-portal.extremely-long-company-name-example.co.uk";

type Box = { readonly left: number; readonly right: number };

type Geometry = {
  readonly viewport: number;
  readonly pill: Box;
  readonly chip: Box | null;
  readonly backToTop: Box | null;
};

describe("the scan breadcrumb", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss(siteStylesheetEntry);
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  /** A scan with a score, or a Dutch page of a scan without a score (the widest chip and label). */
  const measure = async (width: number, domain: string, scored = true): Promise<Geometry> => {
    const markup = renderToStaticMarkup(
      scored ? (
        <AppNav
          locale="en"
          currentPath={`/scan/${domain}`}
          navScanDomain={domain}
          navScanStatus="complete"
          navScanScore={96}
          navScanGrade="A"
          navScanBand="green"
        />
      ) : (
        <AppNav
          locale="nl"
          currentPath={`/scan/${domain}`}
          navScanDomain={domain}
          navScanStatus="complete"
        />
      ),
    );
    const page = await (browser ?? (await chromium.launch())).newPage({
      viewport: { width, height: 800 },
    });
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body>${markup}</body></html>`,
    );
    const geometry = await page.evaluate((): Geometry => {
      const box = (element: Element | null | undefined): Box | null => {
        if (element === null || element === undefined) {
          return null;
        }
        const rect = element.getBoundingClientRect();
        return rect.width === 0 ? null : { left: rect.left, right: rect.right };
      };
      const crumb = document.querySelector("[data-breadcrumb]");
      const pill = crumb?.closest(".sub-nav-bar")?.getBoundingClientRect();
      return {
        viewport: document.documentElement.clientWidth,
        pill: { left: pill?.left ?? 0, right: pill?.right ?? 0 },
        chip: box(crumb?.querySelector(".rounded-full.border")),
        backToTop: box(crumb?.querySelector('a[href="#top"]')),
      };
    });
    await page.close();
    return geometry;
  };

  it("keeps the pill and its score chip inside a phone with a long domain", async () => {
    const { viewport, pill, chip } = await measure(390, longDomain);
    expect(pill.right).toBeLessThanOrEqual(viewport);
    expect(chip).not.toBeNull();
    expect(chip?.right ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(pill.right);
  });

  it.each([
    [longDomain, true],
    ["incomplete.example.com", false],
  ])("shows the whole link back to the top on a desktop for %s", async (domain, scored) => {
    const { pill, backToTop } = await measure(1440, domain, scored);
    expect(backToTop).not.toBeNull();
    expect(backToTop?.right ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(pill.right);
  });
});
