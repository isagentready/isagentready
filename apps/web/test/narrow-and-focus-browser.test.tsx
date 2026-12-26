/**
 * Accessibility rules that only a layout shows, in Chromium with the stylesheet of the site: the
 * consent banner does not cover the focus (WCAG 2.4.11), a narrow page does not scroll sideways
 * (1.4.10), a target is 24 pixels high (2.5.8), and the scan field has its focus ring outside.
 */
import type { SideResult } from "@isagentready/rankings-page/compare-model";
import { ScanForm } from "@isagentready/ui/features/scan-form";
import { chromium, type Browser, type Page } from "playwright";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "../../../packages/ui/test/build-css.ts";
import { Stages } from "../src/pages/compare/stages.tsx";
import { MetaBar } from "../src/pages/meta-bar.tsx";
import { MoreRows } from "../src/pages/scan/more-rows.tsx";
import { AnalyticsConsent, trackConsentHeight } from "../src/shell/analytics.tsx";

let css = "";
let browser: Browser | null = null;

beforeAll(async () => {
  css = await buildCss(siteStylesheetEntry);
  browser = await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

const open = async (content: ReactElement, width: number, height = 844): Promise<Page> => {
  const page = await (browser ?? (await chromium.launch())).newPage({
    viewport: { width, height },
    reducedMotion: "reduce",
  });
  await page.setContent(
    `<!doctype html><html lang="en" data-theme="light"><head><style>${css}</style></head><body>${renderToStaticMarkup(content)}</body></html>`,
  );
  return page;
};

/** Runs in the page: the overlap in pixels of the focused element and the banner. */
const overlapWithBanner = (): number => {
  const focused = document.activeElement?.getBoundingClientRect();
  const banner = document.querySelector("#analytics-consent")?.getBoundingClientRect();
  return focused === undefined || banner === undefined ? Infinity : focused.bottom - banner.top;
};

const rows = Array.from({ length: 40 }, (_, index) => `Link ${index}`);

const LinksWithBanner = (): ReactElement => (
  <>
    <main>
      {rows.map((row) => (
        <a key={row} href={`#${row}`} className="block h-11">
          {row}
        </a>
      ))}
    </main>
    <AnalyticsConsent locale="en" />
  </>
);

describe("the consent banner", () => {
  it.each([
    [390, 844],
    [1440, 900],
  ])("leaves each focused link visible at %i by %i px", async (width, height) => {
    const page = await open(<LinksWithBanner />, width, height);
    const banner = page.locator("#analytics-consent");
    await banner.evaluate(trackConsentHeight);
    await banner.evaluate((element: HTMLElement) => {
      element.hidden = false;
    });
    await page.waitForFunction(
      () => document.documentElement.style.getPropertyValue("--consent-height") > "0px",
    );
    const overlaps: Array<number> = [];
    for (const _row of rows) {
      await page.keyboard.press("Tab");
      overlaps.push(await page.evaluate(overlapWithBanner));
    }
    await page.close();
    expect(Math.max(...overlaps)).toBeLessThanOrEqual(0);
  });

  it("reserves no space after the visitor makes a choice", async () => {
    const page = await open(<LinksWithBanner />, 390);
    const space = await page.evaluate(() => [
      getComputedStyle(document.body).paddingBottom,
      getComputedStyle(document.documentElement).scrollPaddingBottom,
    ]);
    await page.close();
    expect(space).toEqual(["0px", "auto"]);
  });

  it("stays inside a short viewport, so each part of its text can scroll into view", async () => {
    const page = await open(<LinksWithBanner />, 320, 256);
    const top = await page.locator("#analytics-consent").evaluate((element: HTMLElement) => {
      element.hidden = false;
      return element.getBoundingClientRect().top;
    });
    await page.close();
    expect(top).toBeGreaterThanOrEqual(0);
  });
});

const side = (domain: string): SideResult => ({
  domain,
  score: 88,
  grade: "B",
  methodologyVersion: "2027-01",
  segments: [],
  stages: [],
  waf: null,
  completedAt: Date.UTC(2026, 11, 22),
});

describe("the narrow layouts", () => {
  it("wraps a long control below a list instead of a sideways scroll at 320 px", async () => {
    const page = await open(
      <div className="px-8">
        <MoreRows summary="Nog 1 oplossing" action="Bekijk alle 6 oplossingen in het actieplan">
          <p>Rows</p>
        </MoreRows>
      </div>,
      320,
    );
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    await page.close();
    expect(width).toBe(320);
  });

  it.each([390, 768])("shows the full name of each compared site at %i px", async (width) => {
    const page = await open(
      <div className="px-4">
        <Stages
          locale="en"
          view={{
            state: "compare",
            a: side("cloudflare.com"),
            b: side("developers.example.com"),
            comparable: true,
            reason: null,
            methodologyVersion: "2027-01",
            wins: { a: 0, b: 0, tied: 0 },
            categories: [],
            profiles: [],
          }}
        />
      </div>,
      width,
    );
    const clipped = await page
      .locator("#compare-stages-result a")
      .evaluateAll((links) => links.filter((link) => link.scrollWidth > link.clientWidth).length);
    await page.close();
    expect(clipped).toBe(0);
  });

  it("gives each link of the page bar a target of 24 px high", async () => {
    const page = await open(
      <MetaBar pill="1.0" linksLabel="On this page" links={[{ href: "#spec", label: "The spec" }]}>
        <span>Text</span>
      </MetaBar>,
      1440,
    );
    const box = await page.locator("nav a").boundingBox();
    await page.close();
    expect(box?.height).toBeGreaterThanOrEqual(24);
  });
});

describe("the scan field", () => {
  it.each([390, 1440])("has one focus ring around its visible edge at %i px", async (width) => {
    const page = await open(
      <ScanForm variant="pill" placeholder="yourwebsite.com" buttonText="Scan now" />,
      width,
    );
    await page.locator("input").focus();
    // The reduced motion rule shortens the transitions of the outline but keeps them.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((animation) => animation.finished)),
    );
    const rings = await page.evaluate(() =>
      [...document.querySelectorAll("form *")]
        .filter((element) => getComputedStyle(element).outlineStyle === "solid")
        .map((element) => [
          element.tagName,
          getComputedStyle(element).outlineWidth,
          element.getBoundingClientRect().height >= 54,
        ]),
    );
    await page.close();
    expect(rings).toEqual([["DIV", "2px", true]]);
  });
});
