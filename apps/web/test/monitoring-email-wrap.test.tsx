/**
 * The monitoring e-mail confirmation displays a masked e-mail address that a person typed, and the
 * setup views display a typed domain and proof URL. A domain label has up to 63 characters without
 * a break opportunity, so the text must wrap inside a 375 px phone viewport.
 */
import path from "node:path";
import type { MonitoringView } from "@isagentready/monitoring-page/model";
import tailwindcss from "@tailwindcss/vite";
import { chromium, type Browser, type Page } from "playwright";
import { renderToStaticMarkup } from "react-dom/server";
import { build, type Rolldown } from "vite-plus";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { Acquisition, WorkspaceSignInForm } from "../src/pages/monitoring/acquisition.tsx";
import { MonitoringPage } from "../src/pages/monitoring/page.tsx";
import { ProofSteps } from "../src/pages/monitoring/proof.tsx";

const webRoot = path.join(import.meta.dirname, "..");
const stylesheetEntry = path.join(webRoot, "src/styles.css");

const isOutput = (value: unknown): value is Rolldown.RolldownOutput =>
  typeof value === "object" && value !== null && "output" in value;

const buildCss = async (): Promise<string> => {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    root: webRoot,
    plugins: [tailwindcss()],
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      rollupOptions: { input: stylesheetEntry },
    },
  });
  return (Array.isArray(result) ? result : [result])
    .filter(isOutput)
    .flatMap((output) => output.output)
    .map((file) => (file.type === "asset" && typeof file.source === "string" ? file.source : ""))
    .join("\n");
};

/** A masked e-mail address whose domain has no break opportunity and exceeds a phone column. */
const longMaskedEmail = `m***@${"x".repeat(48)}.example`;

/** A domain with a 63-character label and no break opportunity. */
const longDomain = `${"w".repeat(63)}.example`;

const baselineView: MonitoringView = {
  _tag: "Site",
  capability: "manage",
  workspace: false,
  site: {
    id: "site-1",
    domain: longDomain,
    status: "verified",
    schedule: null,
    maskedEmail: null,
  },
  sensitiveReady: false,
  projection: {
    state: "healthy",
    displayState: "healthy",
    statusDescriptor: {
      badge: "on_track",
      headingKey: "healthy",
      renderHeadingKey: "healthy",
      bodyKey: "healthy",
      primaryAction: null,
      action: null,
      actionLabelKey: null,
      icon: "ph-check-circle",
      tone: "positive",
    },
    operation: "completed",
    selectedResult: "on_track",
    selectedResultAt: 1_800_000_000_000,
    frequency: "every_day",
    selectedCheckCount: 1,
    lastCheckedAt: 1_800_000_000_000,
    nextCheckAt: 1_800_086_400_000,
    delivery: null,
    timeline: [],
    standardsUpdate: null,
  },
  hasPolicy: false,
  selectedChecks: [],
  history: [],
  instructions: null,
  startingPoints: null,
  baselineScan: null,
  result: null,
  outcomeImports: null,
};

describe("monitoring phone wrapping", () => {
  let css = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    css = await buildCss();
    browser = await chromium.launch();
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const phonePage = async (): Promise<Page | null> => {
    expect(browser).not.toBeNull();
    return browser === null ? null : browser.newPage({ viewport: { width: 375, height: 812 } });
  };

  it.each([640, 768, 1024, 1280, 1440])(
    "gives the Dutch workspace e-mail field room for an address at %i px",
    async (width) => {
      const markup = renderToStaticMarkup(
        <WorkspaceSignInForm locale="nl" form={null} notice={null} />,
      );
      expect(browser).not.toBeNull();
      if (browser === null) return;
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.setContent(
        `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><main>${markup}</main></body></html>`,
      );
      const fieldWidth = await page.evaluate(
        () => document.querySelector("#workspace-email")?.getBoundingClientRect().width ?? 0,
      );
      await page.close();
      expect(fieldWidth).toBeGreaterThanOrEqual(240);
    },
  );

  it("wraps a long masked e-mail address inside a 375 px phone viewport", async () => {
    const markup = renderToStaticMarkup(
      <Acquisition
        locale="en"
        form={{
          name: "setup",
          state: "email_sent",
          errors: {},
          values: {
            url: "https://example.com",
            email: `owner@${"x".repeat(48)}.example`,
          },
          maskedEmail: longMaskedEmail,
        }}
        notice={null}
        recoveryOpen={false}
      />,
    );
    const page = await phonePage();
    if (page === null) return;
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><main>${markup}</main></body></html>`,
    );
    const result = await page.evaluate(() => {
      const strong = document.querySelector("#monitoring-email-confirmation strong");
      const container = document.querySelector("#monitoring-email-confirmation");
      const strongRight = strong
        ? Math.max(...[...strong.getClientRects()].map((rect) => rect.right))
        : 0;
      const containerRight = container?.getBoundingClientRect().right ?? 0;
      return {
        found: strong !== null,
        lines: strong?.getClientRects().length ?? 0,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        exceedsCard: strongRight > containerRight + 0.5,
      };
    });
    expect(result).toEqual({
      found: true,
      lines: expect.any(Number),
      overflow: 0,
      exceedsCard: false,
    });
    expect(result.lines).toBeGreaterThan(1);
    await page.close();
  });

  it("wraps a long domain in the verification handoff inside a 375 px phone viewport", async () => {
    const proofUrl = `https://${longDomain}/.well-known/isagentready-verification.txt`;
    const markup = renderToStaticMarkup(
      <ProofSteps
        locale="en"
        siteId="site-1"
        domain={longDomain}
        instructions={{
          method: "file",
          challenge: "verify-token-0123456789abcdef0123456789abcdef",
          recordName: null,
          proofUrl,
          expiresAt: Date.UTC(2026, 11, 31),
        }}
        checkAction="check_proof"
      />,
    );
    const page = await phonePage();
    if (page === null) return;
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><main class="px-4">${markup}</main></body></html>`,
    );
    const result = await page.evaluate(
      ({ expectedDomain, expectedUrl }) => {
        const card = document.querySelector("#developer-handoff");
        // The lines of the note have a size only while the disclosure is open.
        card?.querySelector("details")?.setAttribute("open", "");
        const cardRight = card?.getBoundingClientRect().right ?? 0;
        const cardText = card?.textContent ?? "";
        const range = document.createRange();
        const paragraphs = [...(card?.querySelectorAll("p") ?? [])];
        const exceedsCard = paragraphs.some((p) => {
          range.selectNodeContents(p);
          return [...range.getClientRects()].some((rect) => rect.right > cardRight + 0.5);
        });
        return {
          found: card !== null,
          hasDomain: cardText.includes(expectedDomain),
          hasProofUrl: cardText.includes(expectedUrl),
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          exceedsCard,
        };
      },
      { expectedDomain: longDomain, expectedUrl: proofUrl },
    );
    expect(result).toEqual({
      found: true,
      hasDomain: true,
      hasProofUrl: true,
      overflow: 0,
      exceedsCard: false,
    });
    await page.close();
  });

  it("wraps a long domain on the first baseline scan button inside a 375 px phone viewport", async () => {
    const markup = renderToStaticMarkup(
      <MonitoringPage
        data={{
          view: baselineView,
          notice: null,
          posted: null,
          recoveryOpen: false,
          tab: "overview",
        }}
        locale="en"
      />,
    );
    const page = await phonePage();
    if (page === null) return;
    await page.setContent(
      `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><main>${markup}</main></body></html>`,
    );
    const result = await page.evaluate((expectedDomain) => {
      const form = [...document.querySelectorAll("form")].find((candidate) =>
        candidate.querySelector('input[name="_action"][value="start_baseline_scan"]'),
      );
      const button = form?.querySelector("button[type='submit']") ?? null;
      const card = form?.parentElement ?? null;
      const buttonText = button?.textContent ?? "";
      const buttonRight = button?.getBoundingClientRect().right ?? 0;
      const cardRight = card?.getBoundingClientRect().right ?? 0;
      return {
        found: button !== null,
        hasDomain: buttonText.includes(expectedDomain),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        exceedsCard: buttonRight > cardRight + 0.5,
      };
    }, longDomain);
    expect(result).toEqual({
      found: true,
      hasDomain: true,
      overflow: 0,
      exceedsCard: false,
    });
    await page.close();
  });
});
