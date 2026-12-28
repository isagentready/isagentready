/**
 * Accessibility rules that only a layout shows, in Chromium with the stylesheet of the site: the
 * consent banner does not cover the focus (WCAG 2.4.11), a narrow page does not scroll sideways
 * (1.4.10), a target is 24 pixels high (2.5.8), the scan field has its focus ring outside and does
 * not clip its selection, and the scan details start below the start of the title.
 */
import type { SideResult } from "@isagentready/rankings-page/compare-model";
import { buildScanPage } from "@isagentready/scan-page/build";
import { ScanForm } from "@isagentready/ui/features/scan-form";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { chromium, type Browser, type Page } from "playwright";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildCss, siteStylesheetEntry } from "../../../packages/ui/test/build-css.ts";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { currentScan, pageInput } from "../../../packages/scan-page/test/fixtures.ts";
import { Stages } from "../src/pages/compare/stages.tsx";
import { MetaBar } from "../src/pages/meta-bar.tsx";
import { ScanField, ScanPill } from "../src/pages/scan-field.tsx";
import { MoreRows } from "../src/pages/scan/more-rows.tsx";
import { PageHeader } from "../src/pages/scan/page-scan/page-header.tsx";
import { ReportHeader } from "../src/pages/scan/report-header.tsx";
import { AnalyticsConsent, trackConsentHeight } from "../src/shell/analytics.tsx";
import { pageScanView } from "./fixtures/page-scans.ts";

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
    `<!doctype html><html lang="en" data-theme="light" class="scroll-pt-28"><head><style>${css}</style></head><body class="min-h-dvh flex flex-col">${renderToStaticMarkup(content)}</body></html>`,
  );
  return page;
};

/** Runs in the page: the center of the focused element is in the viewport and nothing covers it. */
const focusIsVisible = (): boolean => {
  const focused = document.activeElement;
  if (focused === null || focused === document.body) {
    return false;
  }
  const box = focused.getBoundingClientRect();
  const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return top !== null && focused.contains(top);
};

/** Shows or hides the banner, as the analytics client does, and waits for its new height. */
const setBanner = async (page: Page, visible: boolean): Promise<void> => {
  await page.locator("#analytics-consent").evaluate((element: HTMLElement, show) => {
    element.hidden = !show;
  }, visible);
  await page.waitForFunction((show) => {
    const height = document.documentElement.style.getPropertyValue("--consent-height");
    return show ? Number.parseInt(height, 10) > 0 : height === "0px";
  }, visible);
};

const openWithBanner = async (width: number, height: number): Promise<Page> => {
  const page = await open(<LinksWithBanner />, width, height);
  await page.locator("#analytics-consent").evaluate(trackConsentHeight);
  await setBanner(page, true);
  return page;
};

/**
 * Waits for the end of each transition. The reduced motion rule shortens the transitions but keeps
 * them, so the first frame still has the old value.
 */
const settle = async (page: Page): Promise<void> => {
  await page.evaluate(async () => {
    document.body.getBoundingClientRect();
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
  });
};

/** The space that the page reserves for the banner. */
const reservedSpace = async (page: Page): Promise<ReadonlyArray<string>> => {
  await settle(page);
  return page.evaluate(() => [
    getComputedStyle(document.body).paddingBottom,
    getComputedStyle(document.documentElement).scrollPaddingBottom,
  ]);
};

const rows = Array.from({ length: 40 }, (_, index) => `Link ${index}`);

const LinksWithBanner = (): ReactElement => (
  <>
    <header className="sticky top-0 z-40 h-20 shrink-0 bg-base-200">Header</header>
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
    [320, 256],
    [320, 512],
    [390, 844],
    [844, 390],
    [1440, 900],
  ])("leaves each focused control visible at %i by %i px", async (width, height) => {
    const page = await openWithBanner(width, height);
    const hidden: Array<string> = [];
    for (const row of rows) {
      await page.keyboard.press("Tab");
      if (!(await page.evaluate(focusIsVisible))) {
        hidden.push(row);
      }
    }
    await page.close();
    expect(hidden).toEqual([]);
  });

  it("reserves its space only while it is open and on a screen", async () => {
    const page = await openWithBanner(390, 844);
    const opened = await reservedSpace(page);
    await page.emulateMedia({ media: "print" });
    const printed = await reservedSpace(page);
    const bannerPrints = await page.locator("#analytics-consent").isVisible();
    await page.emulateMedia({ media: "screen" });
    await setBanner(page, false);
    const closed = await reservedSpace(page);
    await page.close();
    expect(opened).not.toContain("0px");
    expect(opened).not.toContain("auto");
    expect(printed).toEqual(["0px", "auto"]);
    expect(bannerPrints).toBe(false);
    expect(closed).toEqual(["0px", "auto"]);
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

  it.each([320, 390, 768])("shows the full name of each compared site at %i px", async (width) => {
    const page = await open(
      <div className="px-4">
        <Stages
          locale="en"
          view={{
            state: "compare",
            a: side("cloudflare.com"),
            b: side("developer.documentation.example.com"),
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

/** Runs in the page: each element of the form with an outline, its width and if it is tall. */
const focusRings = (): ReadonlyArray<ReadonlyArray<string | boolean>> =>
  [...document.querySelectorAll("form *")]
    .filter((element) => getComputedStyle(element).outlineStyle === "solid")
    .map((element) => [
      element.tagName,
      getComputedStyle(element).outlineWidth,
      element.getBoundingClientRect().height >= 54,
    ]);

describe.each(["pill", "dark"] as const)("the %s scan field", (variant) => {
  it.each([390, 1440])(
    "moves one focus ring from the field to the button at %i px",
    async (width) => {
      const page = await open(
        <ScanForm variant={variant} placeholder="yourwebsite.com" buttonText="Scan now" />,
        width,
      );
      await page.keyboard.press("Tab");
      await settle(page);
      const field = await page.evaluate(focusRings);
      await page.keyboard.press("Tab");
      await settle(page);
      const button = await page.evaluate(focusRings);
      await page.close();
      expect(field).toEqual([["DIV", "2px", true]]);
      expect(button).toEqual([["BUTTON", "2px", true]]);
    },
  );

  it("shows no keyboard hint at 1440 px", async () => {
    const page = await open(
      <ScanForm variant={variant} placeholder="yourwebsite.com" buttonText="Scan now" />,
      1440,
    );
    const text = await page.locator("form").innerText();
    await page.close();
    expect(text).not.toContain("⌘");
  });
});

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en"] }),
});

const scanCopy = { placeholder: "yourwebsite.com", buttonText: "Scan now" };
const entryCopy = { ...scanCopy, locale: "en", origin: { type: "about" } } as const;

describe.each([
  ["light pill", () => <ScanForm {...scanCopy} variant="pill" />],
  ["dark pill", () => <ScanForm {...scanCopy} variant="dark" />],
  ["about page field", () => <ScanField {...entryCopy} size="md" />],
  ["dark block pill", () => <ScanPill {...entryCopy} />],
])("the selection in the %s", (_name, form) => {
  it.each([390, 1440])("keeps its square corners at %i px", async (width) => {
    const page = await open(
      <RouterContextProvider router={router}>{form()}</RouterContextProvider>,
      width,
    );
    // A radius clips the selection, and it also takes the corner out of the hit area.
    const corners = await page.locator("[data-url-input]").evaluate((input) => {
      const box = input.getBoundingClientRect();
      return [box.top + 0.5, box.bottom - 0.5].map(
        (y) => document.elementFromPoint(box.left + 0.5, y) === input,
      );
    });
    await page.close();
    expect(corners).toEqual([true, true]);
  });
});

const siteHeader = (): ReactElement => {
  const model = buildScanPage(dependencies, pageInput(currentScan()));
  return model.kind === "scan" && model.result !== null ? (
    <ReportHeader
      page={model}
      result={model.result}
      locale="en"
      site="isagentready"
      rescan={null}
    />
  ) : (
    expect.unreachable("expected a completed scan")
  );
};

const pageHeader = (): ReactElement => (
  <PageHeader
    page={pageScanView({})}
    locale="en"
    rescan={{ action: "/en/scan", url: "https://example.com/" }}
  />
);

describe.each([
  ["site", siteHeader],
  ["page", pageHeader],
])("the header of a %s scan", (_kind, header) => {
  it.each([390, 768, 1440])("starts the scan details below the title at %i px", async (width) => {
    const page = await open(header(), width);
    // The left edge of a row, with the favicon or the icon that comes before its text.
    const starts = await page.evaluate(() => {
      const title = document.querySelector("h1");
      const details = [...document.querySelectorAll("#result-header p")].find((element) =>
        /scanned/i.test(element.textContent),
      );
      const items = [...document.querySelectorAll("#result-header *")].filter(
        (element) =>
          element.getBoundingClientRect().width > 1 &&
          (element === title || !element.contains(title)) &&
          (element === details || !element.contains(details ?? null)),
      );
      return [title, details].map((text) => {
        const row = text?.getBoundingClientRect() ?? new DOMRect();
        return Math.min(
          ...items
            .map((element) => element.getBoundingClientRect())
            .filter((box) => box.top < row.bottom && box.bottom > row.top)
            .map((box) => box.left),
        );
      });
    });
    await page.close();
    expect(starts[0]).toBeGreaterThan(0);
    expect(starts[1]).toBe(starts[0]);
  });
});
