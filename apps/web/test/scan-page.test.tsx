/**
 * The server HTML of each state of the scan page, from synthetic stored scans. A hostile scan
 * checks that text from a scanned site stays text and that only http and https URLs are links.
 */
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { ReportV4 } from "../../../packages/report/src/next/report-v4.ts";
import * as Schema from "effect/Schema";
import type { StoredScan } from "../../../packages/report/src/stored-scan.ts";
import { completeResult } from "../../api/test/support/results.ts";
import { paraglideMiddleware } from "@isagentready/i18n/server";
import * as Result from "effect/Result";
import { AppNav } from "@isagentready/ui/layout/app-nav";
import { buildScanPage, type ScanPageInput } from "@isagentready/scan-page/build";
import type { ScanPage, ScanPageModel } from "@isagentready/scan-page/model";
import { scanReportView } from "../../../packages/scan-page/src/report-v4.ts";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import {
  compositeRgba,
  contrastRatio,
  extractBlock,
  extractCustomProp,
  parseColorToLinearRgb,
  type Rgb,
} from "../../../packages/ui/test/color-contrast.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  apiScan,
  currentScan,
  hostileScan,
  hostileText,
  olderScan,
  pageInput,
  previousScan,
} from "../../../packages/scan-page/test/fixtures.ts";
import { dependencies } from "../../../packages/scan-page/test/dependencies.ts";
import { OG_CARD_VERSION } from "@isagentready/rendering/keys";
import { noScanHead, scanHead } from "../src/pages/scan/head.ts";
import { baseUrl, internalDetailHref, localizedReferences } from "../src/pages/scan/paths.ts";
import { parseScanPath, scanNav } from "../src/pages/scan/route-data.ts";
import { ScanPageView, type ScanPost } from "../src/pages/scan/scan-page.tsx";
import {
  progressAnnouncement,
  progressSteps,
  progressSubtitle,
} from "../src/pages/scan/state-views.tsx";
import { headlineCategoryLabels, version202701 } from "@isagentready/scanner/methodology-2027-01";
import { ReportDetails } from "../src/pages/scan/report-details.tsx";
import { categoryDesign, categoryNote, lostPoints } from "../src/pages/scan/report-copy.ts";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ["/en/scan/example.com"] }),
});

const render = (
  model: ScanPageModel,
  post: ScanPost | null = null,
  locale: "en" | "nl" = "en",
  site: "isagentready" | "webmcpaudit" = "isagentready",
): string =>
  renderToString(
    <RouterContextProvider router={router}>
      <ScanPageView model={model} locale={locale} site={site} post={post} />
    </RouterContextProvider>,
  );

const page = (input: ScanPageInput): ScanPage => {
  const model = buildScanPage(dependencies, input);
  return model.kind === "scan" ? model : expect.unreachable("expected a scan page");
};

const hrefs = (html: string): ReadonlyArray<string> =>
  [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? "");

const stylesheet = readFileSync(
  path.join(import.meta.dirname, "../../../packages/ui/src/styles/app.css"),
  "utf8",
);

const themeBlock = (theme: string): string =>
  extractBlock(stylesheet, new RegExp(`@plugin "daisyui/theme"\\s*\\{\\s*name:\\s*"${theme}"`));

/** The color of a theme token, with a translucent `rgb(r g b / a%)` laid over `below`. */
const colorOf = (block: string, name: string, below: Rgb | null): Rgb => {
  const raw = extractCustomProp(block, `--color-${name}`) ?? "";
  const translucent = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([\d.]+)%\s*\)$/.exec(raw);
  if (translucent === null || below === null) {
    return parseColorToLinearRgb(raw);
  }
  const [r, g, b, alpha] = translucent.slice(1).map(Number);
  return compositeRgba(`rgba(${r}, ${g}, ${b}, ${(alpha ?? 0) / 100})`, below);
};

describe("the scan page states", () => {
  it("renders a completed result with every category and checkpoint in the server HTML", () => {
    const model = page(pageInput(currentScan()));
    const html = render(model);
    expect(html).toContain('id="completed-result"');
    expect(html).toContain("example.com");
    for (const category of model.result !== null && "headline" in model.result
      ? model.result.categories
      : []) {
      expect(html).toContain(`id="cat-${category.id}"`);
      for (const checkpoint of category.checkpoints) {
        expect(html).toContain(`id="cp-${checkpoint.id}"`);
      }
    }
    expect(html).toContain('id="quick-wins"');
    expect(html).toContain('id="readiness-badge"');
    expect(html).toContain('id="detailed-report-request"');
    expect(html).toContain('id="report-exports"');
    expect(html).toContain("?export=markdown");
    expect(html).toContain("?export=prompt");
    expect(html).not.toContain("(contract");
    expect(html).toContain('data-reason-code="example_missing"');
  });

  it("shows the favicon of the website before its name, with the first letter as fallback", () => {
    const html = render(page(pageInput(currentScan())));
    expect(html).toMatch(/data-domain="example\.com"[^>]*data-initial="E"/);
  });

  it("underlines the homepage link in the meta line, so color is not its only cue", () => {
    const html = render(page(pageInput(currentScan())));
    const link = /<a href="https:\/\/example\.com"[^>]*>/.exec(html)?.[0] ?? "";
    const classes = /class="([^"]*)"/.exec(link)?.[1]?.split(" ") ?? [];
    expect(classes).toContain("underline");
    // The underline is the cue, so it needs 3:1 against the page in both themes.
    const decoration = classes
      .map((name) => /^decoration-base-content(?:\/(\d+))?$/.exec(name))
      .find((match) => match !== null);
    expect(decoration).toBeDefined();
    const alpha = Number(decoration?.[1] ?? 100) / 100;
    const byte = (channel: number): number =>
      Math.round(
        255 * (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055),
      );
    for (const theme of ["light", "dark"]) {
      const block = themeBlock(theme);
      const page = colorOf(block, "base-100", null);
      const [r, g, b] = colorOf(block, "base-content", null).map(byte);
      const line = compositeRgba(`rgba(${r}, ${g}, ${b}, ${alpha})`, page);
      expect(contrastRatio(line, page), theme).toBeGreaterThanOrEqual(3);
    }
  });

  it("shows the training exposure as the only supplemental evidence", () => {
    const html = render(page(pageInput(currentScan())));
    expect(html).toContain('id="supplemental-evidence"');
    expect(html).toContain("AI training exposure. The score does not change.");
    // The browser probe is removed: no browser task panel and no AI visitor test.
    expect(html).not.toContain('id="browser-task-evidence"');
    expect(html).not.toContain('id="journey-contradiction"');
    expect(html).not.toContain("AI visitor");
  });

  it("renders a queued scan with its position and the refresh for a browser without JavaScript", () => {
    const html = render(page(pageInput(null, { queuePosition: 3 })));
    expect(html).toContain(">Scanning<");
    expect(html).not.toContain(">SCANNING<");
    expect(html).toContain("Position 3 in queue");
    expect(html).toContain('data-scan-wait="queued"');
    expect(html).toContain('http-equiv="refresh"');
    expect(html).toContain("<noscript>");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-live="polite"');
    // The live region of the end of the scan exists, empty, before the scan ends.
    expect(html).toMatch(
      /<p role="status" aria-live="polite" class="sr-only" data-scan-arrival=""><\/p>/,
    );
  });

  it("renders a running scan without a queue notice", () => {
    const input = pageInput(null);
    const html = render(page({ ...input, scan: { ...input.scan, status: "running" } }));
    expect(html).toContain("Scanning...");
    expect(html).not.toContain("data-scan-wait");
    expect(html).toContain('role="progressbar"');
    expect(html).not.toContain('aria-valuenow="0"');
    // The live region of the steps exists, empty, so a screen reader hears only later changes.
    expect(html).toMatch(
      /<p role="status" aria-live="polite" class="sr-only" data-scan-live-region=""><\/p>/,
    );
    expect(html).not.toContain("width:0%");
  });

  it("renders each failure kind with its suggestions and a retry form", () => {
    const failed = (message: string): string => {
      const input = pageInput(null);
      return render(
        page({ ...input, scan: { ...input.scan, status: "failed", error_message: message } }),
      );
    };
    expect(failed("Domain not found. Check if the URL is correct.")).toContain(
      "Check if the domain is spelled correctly",
    );
    expect(failed("This site blocks automated access (HTTP 403).")).toContain(
      "A site that blocks all bots is not ready for AI agents",
    );
    const timeout = failed("The scan took too long and was stopped. Try again later.");
    expect(timeout).toContain("Try again in a few minutes");
    expect(timeout).toContain('data-rescan-form=""');
    expect(timeout).toContain('name="scan[url]"');
    expect(timeout).toMatch(/<h1[^>]*>Scan failed<\/h1>/);
  });

  it("draws the warning icon of a failed scan with 3:1 against its tile in both themes", () => {
    const input = pageInput(null);
    const html = render(
      page({ ...input, scan: { ...input.scan, status: "failed", error_message: "Timed out." } }),
    );
    const tile = /<span class="([^"]*)" aria-hidden="true"><span class="ph-warning-bold/.exec(html);
    const classes = tile?.[1]?.split(" ") ?? [];
    const token = (prefix: string): string =>
      classes.find((name) => name.startsWith(prefix))?.slice(prefix.length) ?? "";
    for (const theme of ["light", "dark"]) {
      const block = themeBlock(theme);
      const background = colorOf(block, token("bg-"), null);
      const icon = colorOf(block, token("text-"), background);
      expect(contrastRatio(icon, background), theme).toBeGreaterThanOrEqual(3);
    }
  });

  it("renders a canceled scan as a failed scan with the cancel text", () => {
    const input = pageInput(null);
    const html = render(page({ ...input, scan: { ...input.scan, status: "canceled" } }));
    expect(html).toContain("Scan failed");
    expect(html).toContain("Scan canceled");
  });

  it("renders a site without a scan and a path without a domain", () => {
    const missingSite = render({ kind: "missing", domain: "nothing.example" });
    expect(missingSite).toContain("No scan results found for nothing.example");
    expect(missingSite).toMatch(/<h1[^>]*>Scan not found<\/h1>/);
    expect(missingSite).toContain("Start a scan below.");
    expect(missingSite).not.toContain("Start a scan from the homepage");
    expect(missingSite).toContain('value="nothing.example"');
    expect(missingSite).toContain('action="/en/scan"');
    const noDomain = render({ kind: "missing", domain: null });
    expect(noDomain).toContain("This page does not exist.");
    expect(noDomain).toMatch(/<h1[^>]*>Scan not found<\/h1>/);
  });

  it("renders load failures with a top-level heading", () => {
    const html = renderToString(
      <RouterContextProvider router={router}>
        <ScanPageView
          model={{ kind: "missing", domain: null }}
          locale="en"
          site="isagentready"
          post={null}
          failure={{ kind: "rate-limited", retryAfterSeconds: 60 }}
        />
      </RouterContextProvider>,
    );
    expect(html).toMatch(/<h1[^>]*>Too many requests<\/h1>/);
  });

  it("renders the scan form with the error of a form post", () => {
    const html = render(
      { kind: "missing", domain: null },
      { kind: "form", value: "localhost", error: "Cannot scan local or private addresses" },
    );
    expect(html).toContain("Cannot scan local or private addresses");
    expect(html).toContain('action="/en/scan"');
  });

  it("renders a result under an older methodology version with its own label", () => {
    const html = render(page(pageInput(olderScan())));
    expect(html).toContain("Methodology 2026-08-24");
  });

  it("renders the comparison with an earlier scan", () => {
    const current = currentScan();
    const previous = previousScan();
    const html = render(
      page(
        pageInput(current, {
          compareTo: previous.id,
          compared: previous,
          history: [
            {
              id: current.id,
              completed_at: 20,
              ranking_overall_score: 72,
              ranking_letter_grade: "B",
              methodology_version: current.methodology_version,
            },
            {
              id: previous.id,
              completed_at: 10,
              ranking_overall_score: 72,
              ranking_letter_grade: "B",
              methodology_version: previous.methodology_version,
            },
          ],
        }),
      ),
    );
    expect(html).toContain('id="scan-comparison"');
    expect(html).toMatch(/<details[^>]*id="scan-comparison"[^>]*open/);
    expect(html).toContain("Changes since selected scan");
    // The Comparing link clears the comparison query and uses link semantics instead of aria-pressed.
    const comparedRow =
      html.split('data-compared-scan="true"')[1]?.split('id="scan-comparison"')[0] ?? "";
    expect(comparedRow).toContain('href="/en/scan/example.com"');
    expect(comparedRow).toContain('aria-current="true"');
    expect(comparedRow).toContain("Comparing");
    expect(comparedRow).not.toContain("aria-pressed");
  });

  it("links each site reference of an older report in the locale of a Dutch page", async () => {
    const source = currentScan();
    const withSiteReference: StoredScan = {
      ...source,
      categories: source.categories.map((category) => ({
        ...category,
        checkpoints: category.checkpoints.map((cp) => ({
          ...cp,
          references: [
            { title: "Checkpoint page", url: "https://isagentready.com/en/methodology" },
            { title: "Methodology", url: "/en/methodology?tab=scoring" },
            { title: "Specification", url: "https://example.org/spec" },
          ],
        })),
      })),
    };
    const html = await (
      await paraglideMiddleware(new Request("https://isagentready.com/nl/scan/example.com"), () =>
        Promise.resolve(
          new Response(render(page(pageInput(withSiteReference, { locale: "nl" })), null, "nl")),
        ),
      )
    ).text();
    const links = hrefs(html);
    expect(links).toContain("/nl/methodology");
    expect(links).toContain("/nl/methodology?tab=scoring");
    expect(links.filter((href) => href.includes("/en/methodology"))).toEqual([]);
    expect(links).toContain("https://example.org/spec");
  });

  it("renders a snapshot without the rescan form and without the badge", () => {
    const html = render(page(pageInput(currentScan(), { snapshot: true })));
    expect(html).not.toContain("data-rescan-form");
    expect(html).not.toContain('id="readiness-badge"');
  });

  it("renders the rescan notice inline with one alert role and a close button", () => {
    const html = render(page(pageInput(currentScan())), {
      kind: "rescan",
      notice: { kind: "recent" },
    });
    expect(html).toContain('data-rescan-notice="recent"');
    expect(html).not.toContain("toast-top");
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="close"');
  });
});

type Report4 = Extract<NonNullable<ScanPage["result"]>, { contract_version: "4.0" }>;

/** The Dutch page of a scored 4.0 report: the score, the plan and no raw reason code. */
const expectScoredPage = (html: string, model: ScanPage, report: Report4): void => {
  expect(scanNav(model).scanScore).toBe(report.overall_score);
  expect(html).toContain("data-steps-footnote");
  expect(JSON.stringify(scanHead("isagentready", "nl", model).seo.jsonLd)).toContain(
    '"ratingValue":' + String(report.overall_score),
  );
  expect(html).toContain("ia.ai-crawler-directives");
  expect(html).toMatch(/<article[^>]*data-next-fix=""[^>]*id="qw-ia.ai-crawler-directives"/);
  // The visible text holds no reason code and no Elixir term, also inside a sentence.
  const text = html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ");
  const codes = report.categories.flatMap((category) =>
    category.checkpoints.flatMap((cp) => (cp.reason_code === null ? [] : [cp.reason_code])),
  );
  for (const code of codes) expect(text).not.toContain(code);
  expect(text).not.toMatch(/(^|\s):[a-z][a-z_]{2,}/);
  expect(html).toContain("Na de oplossing");
  expect(html).toContain("Scoregrenzen: A vanaf 90");
  expect(html).toContain("Zo is de score opgebouwd");
};

type HtmlNode = DefaultTreeAdapterMap["childNode"];

/** The text of a node and its children. */
const textOf = (node: HtmlNode): string =>
  node.nodeName === "#text" && "value" in node
    ? node.value
    : "childNodes" in node
      ? node.childNodes.map(textOf).join("")
      : "";

/** The visible text of the first link to `href` in `html`, or `undefined` without such a link. */
const linkText = (html: string, href: string): string | undefined => {
  const find = (nodes: ReadonlyArray<HtmlNode>): HtmlNode | undefined => {
    for (const node of nodes) {
      if ("attrs" in node && node.nodeName === "a") {
        if (node.attrs.some((attr) => attr.name === "href" && attr.value === href)) return node;
      }
      const inner = "childNodes" in node ? find(node.childNodes) : undefined;
      if (inner !== undefined) return inner;
    }
    return undefined;
  };
  const link = find(parseFragment(html).childNodes);
  return link === undefined ? undefined : textOf(link).trim();
};

/** The Dutch page of a 4.0 report without a score: the outcome, no plan, and for a blocked scan the gate. */
const expectUnscoredPage = (html: string, model: ScanPage, report: Report4): void => {
  const head = scanHead("isagentready", "nl", model);
  const blocked = report.outcome.status === "not_measurable";
  expect(scanNav(model).scanScore).toBeUndefined();
  expect(html).not.toContain('id="readiness-badge"');
  // Without a badge card, no text sends the visitor to a badge.
  expect(html).not.toContain("zet de badge in je README");
  expect(head.seo.robots).toBe("noindex, follow");
  expect(JSON.stringify(head.seo.jsonLd)).not.toContain("ratingValue");
  expect(head.seo.ogImage).toBe(
    `https://isagentready.com/og/scan/example.com?scan_id=${model.scan.id}&v=${OG_CARD_VERSION}`,
  );
  expect(html).not.toContain("Na de oplossing");
  expect(html).toContain(blocked ? "Niet meetbaar" : "Onvolledige scan");
  expect(html).toContain(blocked ? "geen pagina" : "Niet gemeten");
  if (!blocked) return;
  expect(report.issues).toEqual([]);
  // No page content was read, so no category shows a result.
  expect(html).not.toContain("data-category-state=");
  expect(html).toContain("Laat agents binnen en scan opnieuw");
  expect(html).toContain('data-state="not_reached"');
  expect(html).not.toContain("Aandachtspunten");
  const remedy = html.split("data-remedy=")[1]?.split("data-robots-summary=")[0] ?? "";
  expect(remedy).toContain('data-rescan-form=""');
  expect(remedy).toContain("min-h-11");
  // The owner of a blocked site finds what to allowlist on the scanner identity page.
  expect(linkText(remedy, "/nl/scanner-identity")).toBe("Wat je moet toestaan");
  expect(html).toContain(
    "De scanner heeft de homepage niet ontvangen. De scanner kon de site niet lezen, dus de site krijgt geen score.",
  );
  expect(html).toContain("Laat de homepage botverzoeken met HTTP 200 beantwoorden.");
  expect(html).not.toMatch(/<code>[a-z_]+<\/code>/u);
};

describe("internalDetailHref", () => {
  it("gives a site URL of the report the locale of the page", () => {
    expect(
      internalDetailHref("https://isagentready.com/en/methodology/checkpoints/ia.llms-txt", "nl"),
    ).toBe("/nl/methodology/checkpoints/ia.llms-txt");
    expect(internalDetailHref("https://webmcpaudit.com/nl/methodology?x=1#y", "en")).toBe(
      "/en/methodology?x=1#y",
    );
    expect(internalDetailHref("/en/methodology/checkpoints/ia.llms-txt", "nl")).toBe(
      "/nl/methodology/checkpoints/ia.llms-txt",
    );
    expect(internalDetailHref("/en", "nl")).toBe("/nl");
    expect(internalDetailHref("/en?tab=exports", "nl")).toBe("/nl?tab=exports");
    expect(internalDetailHref("/en#top", "nl")).toBe("/nl#top");
    // The browser resolves the dot segments, so the href gets the locale of the resolved path.
    expect(internalDetailHref("/nl/../en/methodology/checkpoints/ia.llms-txt", "nl")).toBe(
      "/nl/methodology/checkpoints/ia.llms-txt",
    );
  });

  it("keeps the text of a relative URL that does not parse", () => {
    // Before the fix, `new URL` threw for these paths, and the server answered 500.
    for (const url of ["/\\", "/\\[::1"]) {
      expect(internalDetailHref(url, "nl")).toBe(url);
    }
    // A backslash after the first slash starts a host, so this URL is not a page of the site.
    expect(internalDetailHref("/\\evil.example/en/about", "nl")).toBe("/\\evil.example/en/about");
  });

  it("gives each site reference the locale of the page", () => {
    expect(
      localizedReferences(
        [
          { title: "Checkpoint", url: "https://isagentready.com/en/methodology" },
          { title: "Source", url: "https://example.com/en/spec" },
        ],
        "nl",
      ),
    ).toEqual([
      { title: "Checkpoint", url: "/nl/methodology" },
      { title: "Source", url: "https://example.com/en/spec" },
    ]);
  });

  it("keeps an external URL and a path without a locale", () => {
    expect(internalDetailHref("https://example.com/en/docs", "nl")).toBe(
      "https://example.com/en/docs",
    );
    expect(internalDetailHref("/english/page", "nl")).toBe("/english/page");
    expect(internalDetailHref("//isagentready.com/en/x", "nl")).toBe("//isagentready.com/en/x");
  });
});

describe("contract 4.0", () => {
  const stored = (failed: ReadonlyArray<string>, incomplete = false): StoredScan => {
    const run = completeResult(failed);
    return currentScan({
      methodology_version: "2027-01",
      surface_classification: { surfaces: run.surfaces },
      categories: run.categories.map((category) => ({
        ...category,
        weight: 0,
        checkpoints: category.checkpoints.map((cp) => ({
          ...cp,
          checkpoint_id: cp.id,
          ...(incomplete && category.category === "discovery" && cp.id !== "1.8"
            ? {
                status: "skip" as const,
                score: 0,
                max_score: 0,
                reason_code: "not_measured_timeout",
              }
            : {}),
        })),
      })),
    });
  };

  it("shows the place of the scan in the rankings, and no place without one", () => {
    type Position = NonNullable<ScanPageInput["position"]>;
    const weak = ["1.2", "1.3", "2.1", "3.1", "3.2"];
    const ranks = (
      failed: ReadonlyArray<string>,
      position: Position | null,
    ): ReadonlyArray<string> =>
      [
        ...render(page(pageInput(stored(failed), { position }))).matchAll(
          /data-rank=""[^>]*>([^<]*)</g,
        ),
      ].map((match) => (match[1] ?? "").replaceAll("\u00A0", " "));
    const first = { rank: 1, total: 5137, median: 46 };
    // A report with an A or a B starts with the strip. Other reports start with the card.
    expect(ranks([], first)).toEqual(["Top 1%, rank #1 of 5,137"]);
    expect(ranks([], { ...first, rank: 900 })).toEqual(["Rank #900 of 5,137"]);
    expect(ranks(weak, first)).toEqual([
      "Rank 1 of 5,137. Ranked above 99% of sites. The median is 46.",
    ]);
    expect(ranks([], null)).toEqual([]);
    expect(ranks(weak, null)).toEqual([]);
  });

  it("keeps the protocol evidence and selected full report on WebMCP Audit", () => {
    const source = stored(["1.2"]);
    const bundle = Result.getOrThrow(dependencies.builder.snapshotBundle(source, "example.com"));
    const input = pageInput(
      { ...source, public_snapshot: bundle, categories: [] },
      { snapshot: true, site: "webmcpaudit" },
    );
    const html = render(page(input), null, "en", "webmcpaudit");
    expect(scanNav(page(input), "webmcpaudit").scanScore).toBeUndefined();
    expect(scanHead("webmcpaudit", "en", page(input)).seo.robots).toBe("noindex, follow");
    expect(scanHead("webmcpaudit", "en", page(input)).seo.ogImage).toBe(
      `https://webmcpaudit.com/og/scan/example.com?scan_id=${page(input).scan.id}&site=webmcpaudit&v=${OG_CARD_VERSION}`,
    );
    expect(html).toMatch(/data-result-outcome=""[^>]*>Agent interfaces · Not applicable<\/p>/i);
    expect(html).toContain('id="cat-agent_interfaces"');
    expect(html).toContain('data-checkpoint="ia.webmcp-form-quality"');
    expect(html).toContain('data-checkpoint="ia.mcp-discovery"');
    expect(html).not.toContain('id="cat-readable_content"');
    expect(html).not.toContain('data-checkpoint="ia.llms-txt"');
    expect(html).not.toContain('href="#cp-ia.ai-crawler-directives"');
    expect(html).toContain(
      `href="https://isagentready.com/en/scan/example.com/snapshots/${source.id}"`,
    );
  });

  it("shows the frozen protocol score in the audit heading, navigation and metadata", () => {
    const source = { ...stored(["4.5"]), surface_classification: { surfaces: ["website", "api"] } };
    const bundle = Result.getOrThrow(dependencies.builder.snapshotBundle(source, "example.com"));
    const input = pageInput(
      { ...source, public_snapshot: bundle, categories: [] },
      { site: "webmcpaudit" },
    );
    const report = Result.getOrThrow(Schema.decodeUnknownResult(ReportV4)(bundle.reports.en["4"]));
    const category = report.categories.find((item) => item.id === "agent_interfaces");
    if (category?.percentage == null || category.grade === null)
      return expect.unreachable("Expected an interface score");
    expect(category.percentage).not.toBe(report.overall_score);
    const model = page(input);
    expect(scanNav(model, "webmcpaudit")).toMatchObject({
      scanScore: category.percentage,
      scanGrade: category.grade,
    });
    expect(JSON.stringify(scanHead("webmcpaudit", "en", model).seo.jsonLd)).toContain(
      '"ratingValue":' + String(category.percentage),
    );
    const html = render(model, null, "en", "webmcpaudit");
    expect(html).toMatch(
      new RegExp(`data-result-score="".*?Agent interfaces.*?>${category.percentage}</span>`),
    );
    expect(html).toMatch(new RegExp(`data-result-grade=""[^>]*>.*?${category.grade}</p>`));
    expect(html).toContain(
      `href="https://isagentready.com/en/scan/example.com/snapshots/${source.id}"`,
    );
  });

  it("posts the PDF request back to the selected snapshot without JavaScript", () => {
    const source = stored([]);
    const pinned = render(page(pageInput(source, { snapshot: true })), null, "nl");
    const action = /<form([^>]+)>\s*<input[^>]+name="intent" value="report"/.exec(pinned)?.[1];
    if (action === undefined) return expect.unreachable("Expected the report form");
    const snapshotUrl = `https://isagentready.com/nl/scan/example.com/snapshots/${source.id}`;
    const target = / action="([^"]*)"/.exec(action)?.[1] ?? "";
    expect(new URL(target, snapshotUrl).href).toBe(snapshotUrl);
  });

  it("uses each scan's score band for a 72 in history and the breadcrumb", () => {
    const current = stored([]);
    const historical = currentScan();
    const history = [
      {
        id: current.id,
        completed_at: 20,
        ranking_overall_score: 72,
        ranking_letter_grade: "C",
        methodology_version: "2027-01",
      },
      {
        id: previousScan().id,
        completed_at: 10,
        ranking_overall_score: 72,
        ranking_letter_grade: "B",
        methodology_version: historical.methodology_version,
      },
    ];
    const model = page(pageInput(current, { history }));
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    const html = render(model);
    const historyLink = (id: string): string | undefined =>
      html
        .match(/<a\s[^>]*href="[^"]*\/snapshots\/[^"]*"[^>]*>[\s\S]*?<\/a>/g)
        ?.find((link) => link.includes(`href="/en/scan/example.com/snapshots/${id}"`));
    expect(historyLink(current.id)).toMatch(/text-warning[^"]*">72\/100/);
    expect(historyLink(previousScan().id)).toMatch(/text-success[^"]*">72\/100/);
    const breadcrumb = (scan: ScanPage): string => {
      const nav = scanNav(scan);
      return renderToString(
        <AppNav
          currentPath="/scan/example.com"
          navScanDomain="example.com"
          navScanStatus={nav.scanStatus}
          navScanGrade={nav.scanGrade}
          navScanScore={nav.scanScore}
          navScanBand={nav.scanBand}
        />,
      );
    };
    expect(
      breadcrumb({ ...model, result: { ...model.result, overall_score: 72, letter_grade: "C" } }),
    ).toMatch(/text-score-mid-text[^"]*"><span[^>]*>C</);
    const old = page(pageInput(historical));
    if (old.result === null || !("headline" in old.result))
      return expect.unreachable("Expected contract 3.2");
    expect(
      breadcrumb({ ...old, result: { ...old.result, headline: { score: 72, grade: "B" } } }),
    ).toMatch(/bg-score-high [^"]*"><span[^>]*>B</);
  });

  it("shows the 2027-01 category steps in both English and Dutch during a running scan", async () => {
    const input = pageInput(null);
    const model = page({
      ...input,
      scan: { ...input.scan, status: "running", methodology_version: "2027-01" },
    });
    const htmlEn = render(model, null, "en");
    expect(htmlEn).toContain('role="progressbar"');
    expect(htmlEn).toContain('id="scan-progress"');
    expect(htmlEn).toContain("Access and discovery");
    expect(htmlEn).toContain("Readable content");
    expect(htmlEn).toContain("Interaction");
    expect(htmlEn).toContain("Agent interfaces");
    // The labels below the bar are short, so four of them fit on a phone. The list has the names.
    const barOf = (html: string): string =>
      html.slice(html.indexOf('id="scan-progress"'), html.indexOf("data-scan-step-list"));
    expect(barOf(htmlEn)).toContain(">Interfaces<");
    expect(barOf(htmlEn)).not.toContain("Agent interfaces");
    expect(htmlEn).not.toContain("AI Search Signals");
    expect(htmlEn).not.toContain("Security &amp; Trust");

    const htmlNl = await paraglideMiddleware(
      new Request("https://isagentready.com/nl/scan/example.com"),
      () => new Response(render(model, null, "nl")),
    ).then((res) => res.text());
    expect(htmlNl).toContain("Toegang en vindbaarheid");
    expect(htmlNl).toContain("Leesbare inhoud");
    expect(htmlNl).toContain("Interactie");
    expect(htmlNl).toContain("Agentinterfaces");
    expect(barOf(htmlNl)).toContain(">Interfaces<");
    expect(barOf(htmlNl)).not.toContain("Agentinterfaces");
    expect(htmlNl).not.toContain("AI-zoeksignalen");
    expect(htmlNl).not.toContain("Beveiliging &amp; vertrouwen");
  });

  it("translates every scan progress subtitle and maps checker events to 2027-01 steps on /nl", async () => {
    const base = {
      phase: "running" as const,
      checker: "discovery",
      message: "Checking AI Content Discovery...",
      percent: 80,
      queuePosition: 0,
      error: null,
      steps: {
        structured_data: "done",
        semantics: "done",
        agent_protocols: "done",
        security: "done",
        discovery: "active",
      },
      polling: false,
    };

    expect(progressSubtitle(base, "site")).toBe("Checking Access and discovery...");
    expect(progressSteps(base, "site").map((step) => [step.label, step.status])).toEqual([
      ["Access and discovery", "active"],
      ["Readable content", "done"],
      ["Interaction", "done"],
      ["Agent interfaces", "done"],
    ]);
    // Each step keeps the icon of its category on the report and in the rankings.
    expect(progressSteps(base, "site").map((step) => step.icon)).toEqual(
      version202701.categories.map((category) => categoryDesign(category.id).icon),
    );

    const nlResult = await paraglideMiddleware(
      new Request("https://isagentready.com/nl/scan/example.com"),
      () =>
        new Response(
          JSON.stringify({
            checkingDiscovery: progressSubtitle(base, "site"),
            checkingTraining: progressSubtitle(
              {
                ...base,
                checker: "training_exposure",
                message: "Checking AI Training Exposure...",
              },
              "site",
            ),
            fetching: progressSubtitle(
              { ...base, checker: null, message: "Fetching page...", percent: 0 },
              "site",
            ),
            timedOut: progressSubtitle(
              { ...base, checker: "discovery", message: "AI Content Discovery timed out" },
              "site",
            ),
            done: progressSubtitle(
              { ...base, checker: null, message: "Scan complete", percent: 100 },
              "site",
            ),
            steps: progressSteps(base, "site").map((step) => [step.label, step.status]),
          }),
        ),
    ).then((res) => res.json());

    expect(nlResult).toEqual({
      checkingDiscovery: "Toegang en vindbaarheid controleren...",
      checkingTraining: "AI-gebruiksvoorkeuren controleren...",
      fetching: "Pagina ophalen...",
      timedOut: "Time-out bij Toegang en vindbaarheid",
      done: "Scan voltooid",
      steps: [
        ["Toegang en vindbaarheid", "active"],
        ["Leesbare inhoud", "done"],
        ["Interactie", "done"],
        ["Agentinterfaces", "done"],
      ],
    });
  });

  it("lists the 2027-01 scan steps in the category order of the report", () => {
    const rendered = progressSteps(
      {
        phase: "running",
        checker: null,
        message: null,
        percent: 0,
        queuePosition: 0,
        error: null,
        steps: {},
        polling: false,
      },
      "site",
    );
    expect(rendered.map((step) => step.label)).toEqual(
      version202701.categories.map((category) => headlineCategoryLabels[category.id]),
    );
  });

  it("keeps at most one active 2027-01 scan step across the checker sequence", () => {
    const empty = {
      phase: "running" as const,
      checker: null,
      message: null,
      percent: 0,
      queuePosition: 0,
      error: null,
      polling: false,
    };
    const sequence: ReadonlyArray<{
      readonly steps: Readonly<Record<string, string>>;
      readonly expected: ReadonlyArray<string>;
    }> = [
      { steps: {}, expected: ["pending", "pending", "pending", "pending"] },
      {
        steps: { structured_data: "active" },
        expected: ["pending", "active", "pending", "pending"],
      },
      { steps: { structured_data: "done" }, expected: ["pending", "active", "pending", "pending"] },
      {
        steps: { structured_data: "done", semantics: "active" },
        expected: ["pending", "active", "pending", "pending"],
      },
      {
        steps: { structured_data: "done", semantics: "done" },
        expected: ["pending", "done", "done", "pending"],
      },
      {
        steps: { structured_data: "done", semantics: "done", agent_protocols: "active" },
        expected: ["pending", "done", "done", "active"],
      },
      {
        steps: { structured_data: "done", semantics: "done", agent_protocols: "done" },
        expected: ["pending", "done", "done", "active"],
      },
      {
        steps: {
          structured_data: "done",
          semantics: "done",
          agent_protocols: "done",
          security: "active",
        },
        expected: ["pending", "done", "done", "active"],
      },
      {
        steps: {
          structured_data: "done",
          semantics: "done",
          agent_protocols: "done",
          security: "done",
        },
        expected: ["pending", "done", "done", "done"],
      },
      {
        steps: {
          structured_data: "done",
          semantics: "done",
          agent_protocols: "done",
          security: "done",
          discovery: "active",
        },
        expected: ["active", "done", "done", "done"],
      },
      {
        steps: {
          structured_data: "done",
          semantics: "done",
          agent_protocols: "done",
          security: "done",
          discovery: "done",
        },
        expected: ["done", "done", "done", "done"],
      },
    ];

    for (const point of sequence) {
      const rendered = progressSteps({ ...empty, steps: point.steps }, "site");
      const statuses = rendered.map((step) => step.status);
      expect(statuses).toEqual(point.expected);
      expect(statuses.filter((status) => status === "active").length).toBeLessThanOrEqual(1);
    }
  });

  it("compares the frozen headlines and separates an earlier methodology", () => {
    const current = stored([]);
    const previous = { ...stored(["1.2"]), id: previousScan().id };
    const selected = page(pageInput(current, { compareTo: previous.id, compared: previous }));
    expect(selected.comparison).toMatchObject({
      comparable: true,
      resolved: [{ id: "ia.ai-crawler-directives" }],
      new_issues: [],
    });
    const earlier = olderScan();
    expect(
      page(pageInput(current, { compareTo: earlier.id, compared: earlier })).comparison,
    ).toEqual({ comparable: false, reason: "methodology_changed" });
    expect(
      page(pageInput(stored(["1.8"]), { compareTo: previous.id, compared: previous })).comparison,
    ).toEqual({ comparable: false, reason: "score_unavailable" });
  });

  it("names a check with a changed rule below the comparison", async () => {
    const previous = { ...stored(["1.2"]), id: previousScan().id };
    const comparisonText = async (
      scan: StoredScan,
      locale: "en" | "nl",
    ): Promise<string | undefined> => {
      const model = page(pageInput(scan, { compareTo: previous.id, compared: previous, locale }));
      const html = await (
        await paraglideMiddleware(
          new Request(`https://isagentready.com/${locale}/scan/example.com`),
          () => new Response(render(model, null, locale)),
        )
      ).text();
      return /data-corrected-checks=""[^>]*>([^<]*)</.exec(html)?.[1];
    };
    const corrected = { ...stored([]), rule_revision: 2 };
    expect(await comparisonText(corrected, "en")).toMatch(
      /^The rule of this check changed between the two scans, so it does not count as new or resolved: .+\.$/,
    );
    expect(await comparisonText(corrected, "nl")).toMatch(
      /^De regel van deze controle is tussen de twee scans veranderd\. Daarom telt die niet mee als nieuw of opgelost: .+\.$/,
    );
    expect(
      await comparisonText({ ...corrected, categories: stored(["1.3"]).categories }, "en"),
    ).toMatch(/^The rules of these checks changed .+ as new or resolved: 1\.3, 1\.2\.$/);
    expect(await comparisonText(stored([]), "en")).toBeUndefined();
  });

  it.each([
    { failed: ["1.2", "1.3", "2.1", "3.1", "3.2"], incomplete: false, outcome: "scored" },
    { failed: ["1.8"], incomplete: false, outcome: "not_measurable" },
    { failed: ["1.2"], incomplete: true, outcome: "incomplete" },
  ])(
    "renders the frozen $outcome report after the stored observations change",
    async ({ failed, incomplete, outcome }) => {
      const source = stored(failed, incomplete);
      const bundle = Result.getOrThrow(dependencies.builder.snapshotBundle(source, "example.com"));
      const input = pageInput(
        { ...source, categories: [], public_snapshot: bundle },
        { locale: "nl" },
      );
      const model = page(input);
      const report = model.result;
      if (report === null || !("contract_version" in report))
        return expect.unreachable("Expected contract 4.0");
      const renderNl = async (target: ScanPage): Promise<string> =>
        (
          await paraglideMiddleware(
            new Request("https://isagentready.com/nl/scan/example.com"),
            () => new Response(render(target, null, "nl")),
          )
        ).text();
      const html = await renderNl(model);
      expect(report.outcome.status).toBe(outcome);
      expect(html).toContain(`data-report-outcome="${outcome}"`);
      expect(html).toContain('aria-label="Agentreis"');
      const blocked = outcome === "not_measurable";
      // A not-measurable scan read a challenge page, so its categories, checkpoints and panels stay hidden.
      for (const section of blocked ? [] : [...report.categories, ...report.panels]) {
        expect(html).toContain(section.label);
        for (const cp of section.checkpoints)
          expect(html).toContain(`data-checkpoint="${cp.checkpoint_id}"`);
      }
      expect(html.includes('data-checkpoint="')).toBe(!blocked);
      expect(html.includes("Webbeveiligingshygiëne")).toBe(!blocked);
      expect(html).toContain("?export=markdown");
      expect(html).toContain("Download het rapport als JSON");
      expect(html).not.toContain("(contract");
      expect(html).toContain('title="Rapportcontract 4.0"');
      expect(html).toContain("/api/v2/scans/example.com/report?locale=nl");
      expect(html).toMatch(/<a[^>]*href="\/api\/v2\/scans\/example\.com\/report\?locale=nl"/);
      const pinned = await renderNl(page({ ...input, snapshot: true }));
      expect(pinned).not.toContain("/api/v2/scans/example.com/report");
      expect(pinned).toContain(`data-report-outcome="${outcome}"`);
      if (outcome === "scored") expectScoredPage(html, model, report);
      else expectUnscoredPage(html, model, report);
    },
  );

  it("shows a Dutch bot challenge with its remedy and the robots.txt groups", async () => {
    const base = stored(["1.8"]);
    const source: StoredScan = {
      ...base,
      waf_info: { detected: true, provider: "DataDome" },
      categories: base.categories.map((category) => ({
        ...category,
        checkpoints: category.checkpoints.map((cp) =>
          cp.checkpoint_id === "1.8"
            ? { ...cp, reason_code: "bot_access_challenge", observed: { http_status: 403 } }
            : cp.checkpoint_id === "1.2"
              ? {
                  ...cp,
                  observed: {
                    policy_groups: [
                      {
                        user_agent: "*",
                        agents: ["ChatGPT-User"],
                        rules: ["disallow /checkout/"],
                        rule_count: 3,
                      },
                    ],
                  },
                }
              : cp,
        ),
      })),
    };
    const model = page(pageInput(source, { locale: "nl" }));
    const html = await (
      await paraglideMiddleware(
        new Request("https://isagentready.com/nl/scan/example.com"),
        () => new Response(render(model, null, "nl")),
      )
    ).text();
    expect(html).toContain('data-access-gate="access_challenge"');
    // The scanner read the challenge page, so no category shows a result.
    expect(html).not.toContain("data-category-state=");
    expect(html).toContain("De homepage gaf de scanner een botcontrole.");
    expect(html).toContain("Laat geverifieerde agents je openbare pagina");
    expect(html).not.toContain("bot_access_challenge");
    expect(html).not.toContain("Keep rate limits");
    expect(html).toContain("AI-crawlers: ChatGPT-User");
    expect(html).toContain("User-agent: *");
    expect(html.replace(/<!-- -->/g, "")).toMatch(/>Disallow:<\/span> \/checkout\//);
    expect(html).toContain("De groep heeft meer regels dan deze lijst toont.");
    // The policy is one line; the groups come after the remedy.
    expect(html).toMatch(/data-robots-summary=""[\s\S]*?Staat AI-crawlers toe/);
    expect(html.indexOf("data-remedy")).toBeLessThan(html.indexOf('data-robots-group="*"'));
    // The blocker names the bot protection that the scanner detected, and its source.
    expect(html).toMatch(
      /data-bot-protection=""[\s\S]*?Deze site gebruikt DataDome-botbescherming/,
    );
    expect(html).toContain("de headers en cookies van het antwoord van de homepage");
    expect(html).toMatch(/>robots\.txt</);
    // The footnote about the steps applies only to a page with scored categories.
    expect(html).not.toContain("data-steps-footnote");
    // The gate section names the blocker once; the checkpoint shows no raw reason code.
    expect(html.split("De homepage gaf de scanner een botcontrole.").length - 1).toBe(1);
    const audit = page(pageInput(source, { locale: "nl", site: "webmcpaudit" }));
    const auditHtml = await (
      await paraglideMiddleware(
        new Request("https://webmcpaudit.com/nl/scan/example.com"),
        () => new Response(render(audit, null, "nl", "webmcpaudit")),
      )
    ).text();
    expect(auditHtml).toContain('data-access-gate="access_challenge"');
    expect(auditHtml).toContain("Laat geverifieerde agents je openbare pagina");
  });

  it("links each page of the site in the locale of a Dutch scan page", async () => {
    // Before the fix, the report gave each checkpoint link with `/en/`, and the Dutch page kept it.
    const result = stored(["1.1", "2.1"]);
    const gated: StoredScan = {
      ...result,
      categories: result.categories.map((category) => ({
        ...category,
        checkpoints: category.checkpoints.map((cp) =>
          cp.checkpoint_id === "1.8"
            ? { ...cp, reason_code: "bot_access_challenge", observed: { http_status: 403 } }
            : cp,
        ),
      })),
    };
    const sitePaths = async (
      source: StoredScan,
      site: "isagentready" | "webmcpaudit",
    ): Promise<ReadonlyArray<string>> => {
      const html = await (
        await paraglideMiddleware(new Request(`${baseUrl(site)}/nl/scan/example.com`), () =>
          Promise.resolve(
            new Response(render(page(pageInput(source, { locale: "nl", site })), null, "nl", site)),
          ),
        )
      ).text();
      // A link to either site counts: WebMCP Audit links to pages of isagentready.com too.
      return hrefs(html).flatMap((href) => {
        if (href.startsWith("/") && !href.startsWith("//")) {
          return [href];
        }
        const origin = [baseUrl("isagentready"), baseUrl("webmcpaudit")].find((candidate) =>
          href.startsWith(`${candidate}/`),
        );
        return origin === undefined ? [] : [href.slice(origin.length)];
      });
    };
    for (const site of ["isagentready", "webmcpaudit"] as const) {
      for (const source of [result, gated]) {
        const paths = await sitePaths(source, site);
        expect(paths.filter((path) => /^\/en(?:\/|$)/u.test(path))).toEqual([]);
        expect(paths.some((path) => path.startsWith("/nl/methodology/checkpoints/"))).toBe(true);
      }
    }
  });

  it("keeps hostile site text inert and rejects unsafe URLs on contract 4.0", () => {
    const source = stored(["1.2"]);
    const bundle = Result.getOrThrow(dependencies.builder.snapshotBundle(source, "example.com"));
    const report = Result.getOrThrow(Schema.decodeUnknownResult(ReportV4)(bundle.reports.en["4"]));
    const [firstCategory, ...restCategories] = report.categories;
    if (firstCategory === undefined) {
      return expect.unreachable("expected a category");
    }
    const [firstCheckpoint, ...restCheckpoints] = firstCategory.checkpoints;
    if (firstCheckpoint === undefined) {
      return expect.unreachable("expected a checkpoint");
    }
    const hostileReport: ReportV4 = {
      ...report,
      categories: [
        {
          ...firstCategory,
          checkpoints: [
            {
              ...firstCheckpoint,
              name: `${hostileText.markup} ${hostileText.bidi}`,
              details: `${hostileText.markup} ${hostileText.controls} ${hostileText.bidi} ${hostileText.long}`,
              recommendation: `${hostileText.markup} ${hostileText.long}`,
              why: hostileText.bidi,
              detail_url: hostileText.scriptUrl,
              references: [
                { title: hostileText.markup, url: hostileText.scriptUrl },
                { title: "data-ref", url: hostileText.dataUrl },
                { title: "fine-ref", url: "https://example.org/fine" },
              ],
              fix: {
                ...firstCheckpoint.fix,
                summary: `${hostileText.markup} ${hostileText.bidi} ${hostileText.long}`,
                steps: [
                  {
                    order: 1,
                    action: `${hostileText.markup} ${hostileText.controls}`,
                    code_example: `${hostileText.markup} ${hostileText.bidi}`,
                    language: "text",
                  },
                ],
              },
              verify: {
                command: `${hostileText.markup} ${hostileText.controls}`,
                expect: `${hostileText.markup} ${hostileText.bidi}`,
                rescan: `${hostileText.markup} ${hostileText.long}`,
              },
            },
            ...restCheckpoints,
          ],
        },
        ...restCategories,
      ],
    };
    const base = page(pageInput(source));
    const html = render({ ...base, result: scanReportView(hostileReport) });
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).not.toContain('<img src=x onerror="alert(1)">');
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(html).not.toContain("‮");
    expect(html).not.toContain("\u0000");
    expect(html).toContain("\\u202E");
    expect(html).toContain("\\u0000");
    expect(html).not.toContain(hostileText.long);
    for (const href of hrefs(html)) {
      expect(href.startsWith("javascript:")).toBe(false);
      expect(href.startsWith("data:")).toBe(false);
    }
    expect(html).toContain('href="https://example.org/fine"');
    expect(html).toContain("data-reference-unlinked");
  });

  const details = (
    model: ScanPage,
    lens: string | null,
    site: "isagentready" | "webmcpaudit" = "isagentready",
  ): string => {
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    return renderToString(
      <RouterContextProvider router={router}>
        <ReportDetails
          report={model.result}
          site={site}
          locale="en"
          page={model}
          lens={lens}
          onLens={() => undefined}
          rescan={{ action: "/en/scan", url: "example.com" }}
          notice={null}
        />
      </RouterContextProvider>,
    );
  };

  it("hides a journey step without a checkpoint of the selected profile", () => {
    const model = page(pageInput(stored(["1.2"])));
    const all = details(model, null);
    expect(all).toContain('data-journey-group="act"');
    expect(all).not.toContain('data-active-profile-filter="');
    const search = details(model, "ai_search_visibility");
    expect(search).toContain('data-journey-group="find"');
    expect(search).not.toContain('data-journey-group="act"');
    expect(search).toContain('data-active-profile-filter="ai_search_visibility"');
    expect(search).toContain("Clear profile");
    expect(search).toMatch(/<details[^>]*id="cat-access_discovery"[^>]*open/);
  });

  it("names the legacy ids of a checkpoint next to its stable id", () => {
    const html = details(page(pageInput(stored(["1.2"]))), null);
    expect(html).toContain("ia.ai-crawler-directives (1.2)");
    expect(html).toContain('href="/en/methodology/checkpoints/ia.ai-crawler-directives"');
    expect(html).not.toContain(
      'href="https://isagentready.com/en/methodology/checkpoints/ia.ai-crawler-directives"',
    );
  });

  it("gives the first fix its steps and sources, and makes the other fixes a level below the plan", () => {
    const html = details(page(pageInput(stored(["1.2", "3.2", "3.12"]))), null);
    expect(html).toMatch(
      /<article[^>]*data-next-fix=""[\s\S]*?ph-arrow-square-out[\s\S]*?<\/article>/,
    );
    expect(html).toMatch(/<h3[^>]*>Then \d+ more fix(es)?, ordered by potential gain<\/h3>/);
  });

  it("shows the AI skills command in the next steps and not in the report above them", () => {
    const html = render(page(pageInput(stored(["1.2", "2.1", "3.1"]))));
    const [report = "", nextSteps = ""] = html.split('id="next-steps"');
    const commands = (part: string): ReadonlyArray<string> =>
      [...part.matchAll(/<code[^>]*>([\s\S]*?)<\/code>/gu)].map(([, code = ""]) =>
        parseFragment(code).childNodes.map(textOf).join(""),
      );
    expect(report).toContain('id="report-issues"');
    expect(commands(report).join("\n")).not.toContain("claude plugin install");
    expect(nextSteps).toContain("Prefer skills?");
    expect(commands(nextSteps).join("\n")).toContain("claude plugin install");
  });

  it("shows the score and the first fixes before the action plan, with the gains in order", () => {
    const html = render(page(pageInput(stored(["1.2", "1.3", "2.1", "3.1", "3.2"]))));
    const summary = html.split('id="result-summary"')[1]?.split('id="report-issues"')[0] ?? "";
    const top = [...summary.matchAll(/data-top-fix="([^"]+)"/g)].map((match) => match[1]);
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(3);
    // The first fix of the summary is the first fix of the action plan.
    expect(html).toMatch(new RegExp(`<article[^>]*data-next-fix=""[^>]*id="qw-${top[0]}"`));
    expect(summary).toContain("data-category-tiles");
    // The details of the score are in an open disclosure.
    expect(summary).toMatch(/<details[^>]*id="score-build"[^>]*\sopen/);
    expect(summary).toContain("data-steps-footnote");
    // The scan history comes after the summary.
    expect(html.indexOf('id="scan-history"')).toBeGreaterThan(html.indexOf('id="result-summary"'));
    // The gains go down from the first row to the last row, in the success tone.
    const plan = html.split('id="report-issues"')[1]?.split('id="category-results"')[0] ?? "";
    const gains = [...plan.matchAll(/data-checkpoint-points=""[^>]*>\+(\d+) pts</g)].map((match) =>
      Number(match[1]),
    );
    expect(gains).toEqual(gains.toSorted((left, right) => right - left));
    expect(plan).not.toMatch(/data-checkpoint-points=""[^>]*text-error/);
  });

  it("breaks the domain of the title at a dot and never with a hyphen", () => {
    const html = render(page(pageInput(stored(["1.2"]))));
    expect(html).toMatch(/<h1[^>]*hyphens-none[^>]*>[\s\S]*?example<!-- -->\.<wbr\/>com/);
  });

  it("puts the share links in one menu after Compare and Rescan", () => {
    const html = render(page(pageInput(stored(["1.2"]))));
    const header = html.split('id="result-header"')[1]?.split("</header>")[0] ?? "";
    expect(header.indexOf("data-share-menu")).toBeGreaterThan(header.indexOf("data-rescan-form"));
    expect(header.match(/linkedin\.com/g)).toHaveLength(1);
  });

  it("orders the checkpoint rows of a category: failed, partial, passed, then the rest", () => {
    const html = details(page(pageInput(stored(["1.2", "1.3"]))), null);
    const rank: Readonly<Record<string, number>> = { Failed: 0, Partial: 1, Passed: 2 };
    const results = html.split('id="category-results"')[1]?.split('id="report-panels"')[0] ?? "";
    const groups = results.split('data-category-state="').slice(1);
    const all = groups.map((group) =>
      [...group.matchAll(/data-checkpoint-status=""[^>]*>([^<]+)</g)].map(
        (match) => rank[match[1] ?? ""] ?? 3,
      ),
    );
    // The test reads real rows, with a failed row after a passed row in the report order.
    expect(all.flat().length).toBeGreaterThan(4);
    expect(all.flat()).toContain(0);
    for (const ranks of all) expect(ranks).toEqual(ranks.toSorted((left, right) => left - right));
    // An open checkpoint has no second card and no second title.
    expect(html).toContain("data-checkpoint-fix");
    expect(html).not.toMatch(/<h4[^>]*uppercase/);
  });

  it("names the action of each first fix and shows no gain in another unit", () => {
    const model = page(pageInput(stored(["1.2", "1.3", "2.1", "3.1", "3.2"])));
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    const report = model.result;
    const [first, second] = report.issues;
    if (first === undefined || second === undefined) return expect.unreachable("Expected issues");
    const summaryOf = (id: string): string =>
      report.categories
        .flatMap((category) => category.checkpoints)
        .find((cp) => cp.checkpoint_id === id)?.fix.summary ?? "";
    // A fix without a headline change: no checkpoint points in the plan or in the summary.
    const flat: ScanPage = {
      ...model,
      result: { ...report, issues: [first, { ...second, score_impact: null }] },
    };
    const html = render(flat);
    const summary = html.split('id="result-summary"')[1]?.split('id="report-issues"')[0] ?? "";
    expect(summaryOf(first.checkpoint_id)).not.toBe("");
    expect(summary).toContain(summaryOf(first.checkpoint_id));
    const row = html.split(`id="qw-${second.checkpoint_id}"`)[1]?.split("</summary>")[0] ?? "";
    expect(row).not.toContain("data-checkpoint-points");
    expect(html).not.toContain("Potential gain");
    expect(summary.match(/data-gain=""/g)).toHaveLength(1);
  });

  it("uses the recommendation when the fix summary of a first fix is empty", () => {
    const model = page(pageInput(stored(["1.2", "1.3", "2.1", "3.1", "3.2"])));
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    const report = model.result;
    const [issue] = report.issues;
    if (issue === undefined || issue.recommendation === null)
      return expect.unreachable("Expected an issue with a recommendation");
    const html = render({
      ...model,
      result: {
        ...report,
        categories: report.categories.map((category) => ({
          ...category,
          checkpoints: category.checkpoints.map((cp) =>
            cp.checkpoint_id === issue.checkpoint_id
              ? { ...cp, fix: { ...cp.fix, summary: "" } }
              : cp,
          ),
        })),
      },
    });
    const top = html.split(`data-top-fix="${issue.checkpoint_id}"`)[1]?.split("</li>")[0] ?? "";
    expect(top).toMatch(/line-clamp-3[^>]*>([^<]+)</);
    expect(/line-clamp-3[^>]*>([^<]+)</.exec(top)?.[1]).toBe(issue.recommendation);
  });

  it("shows no headline gain next to the protocol score on WebMCP Audit", () => {
    const source = { ...stored(["4.5"]), surface_classification: { surfaces: ["website", "api"] } };
    const html = render(
      page(pageInput(source, { site: "webmcpaudit" })),
      null,
      "en",
      "webmcpaudit",
    );
    const summary = html.split('id="result-summary"')[1]?.split('id="report-issues"')[0] ?? "";
    expect(summary).toContain("data-top-fix");
    expect(summary).not.toContain("data-gain");
  });

  it("shows no headline score change in the action plan on WebMCP Audit", () => {
    const source = {
      ...stored(["1.2", "1.3", "2.1", "3.1", "3.2", "4.5"]),
      surface_classification: { surfaces: ["website", "api"] },
    };
    // One report with a first fix and action rows, each with a headline score change.
    const model = page(pageInput(source));
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    const rows = model.result.issues.slice(1);
    expect(rows.length).toBeGreaterThan(0);
    expect(model.result.issues.every((issue) => (issue.score_impact?.score_delta ?? 0) > 0)).toBe(
      true,
    );
    const planOf = (site: "isagentready" | "webmcpaudit"): string =>
      details(model, null, site)
        .split('id="report-issues"')[1]
        ?.split('id="category-results"')[0] ?? "";
    // The same report on IsAgentReady shows the change of the headline score.
    const site = planOf("isagentready");
    expect(site).toContain("After the fix");
    expect(site).toMatch(/data-checkpoint-points=""[^>]*>\+\d+ pts</);
    const audit = planOf("webmcpaudit");
    expect(audit).toContain("data-next-fix");
    for (const issue of rows) expect(audit).toContain(`id="qw-${issue.checkpoint_id}"`);
    expect(audit).not.toContain("After the fix");
    expect(audit).not.toContain("data-checkpoint-points");
  });

  it("shows no score change on the action rows of a WebMCP Audit report", () => {
    const protocol = Array.from({ length: 30 }, (_, index) => `4.${index + 1}`);
    const source = {
      ...stored(["1.2", ...protocol]),
      surface_classification: { surfaces: ["website", "api"] },
    };
    // The page model of WebMCP Audit keeps only the Agent interfaces issues.
    const model = page(pageInput(source, { site: "webmcpaudit" }));
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    const rows = model.result.issues.slice(1);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((issue) => (issue.score_impact?.score_delta ?? 0) > 0)).toBe(true);
    const plan =
      render(model, null, "en", "webmcpaudit")
        .split('id="report-issues"')[1]
        ?.split('id="category-results"')[0] ?? "";
    for (const issue of rows) expect(plan).toContain(`id="qw-${issue.checkpoint_id}"`);
    expect(plan).not.toContain("After the fix");
    expect(plan).not.toContain("data-checkpoint-points");
  });

  it("gives a category tile without a score its state and reason", () => {
    const model = page(pageInput(stored(["1.2", "1.3", "2.1", "3.1", "3.2"])));
    if (model.result === null || !("contract_version" in model.result))
      return expect.unreachable("Expected contract 4.0");
    const report = model.result;
    const html = render({
      ...model,
      result: {
        ...report,
        categories: report.categories.map((category) =>
          category.id === "agent_interfaces"
            ? {
                ...category,
                state: "unavailable" as const,
                percentage: null,
                grade: null,
                unavailable_reason: "not_measured" as const,
              }
            : category,
        ),
      },
    });
    const tile = html.split('data-category-tile="agent_interfaces"')[0]?.split("<a ").at(-1) ?? "";
    const body = html.split('data-category-tile="agent_interfaces"')[1]?.split("</a>")[0] ?? "";
    expect(tile + body).not.toContain("of 100");
    expect(tile).toContain("Agent interfaces: The scanner could not measure enough");
    expect(body).toContain("Unavailable");
  });

  it("shows fix code and the verify command in titled code blocks with the domain bound", () => {
    const html = details(page(pageInput(stored(["1.2"]))), null);
    const plan = html.split('id="report-issues"')[1]?.split('id="category-results"')[0] ?? "";
    expect(plan).toMatch(
      /data-next-fix-code=""[\s\S]*?# [^<]*robots\.txt[\s\S]*?User-agent:<\/span>(<!-- -->)? OAI-SearchBot/,
    );
    expect(plan).toMatch(/data-verify=""[\s\S]*?curl -sf https:\/\/example\.com\/robots\.txt/);
    expect(plan).toContain("Expected: No Disallow: / rule applies to OAI-SearchBot");
    expect(html).not.toContain("{domain}");
  });

  it("lists every AI usage preference, declared or not", () => {
    const html = details(page(pageInput(stored([]))), null);
    const panel = html.split('id="panel-usage_preferences"')[1] ?? "";
    expect(panel).toMatch(/>not declared</i);
    expect(panel.match(/data-checkpoint="/g)?.length ?? 0).toBeGreaterThan(1);
  });

  it("shows the methodology of WebMCP Audit without the headline line and the step footnote", () => {
    const source = { ...stored(["4.5"]), surface_classification: { surfaces: ["website", "api"] } };
    const model = page(pageInput(source, { site: "webmcpaudit" }));
    const html = details(model, null, "webmcpaudit");
    expect(html).not.toContain("weighted mean of the scored categories");
    expect(html).not.toContain("Soft-404 hygiene (in Find)");
    expect(html).toContain("methodology 2027-01");
  });

  it("explains rescaled weight versus points and formats scores and lost points consistently", () => {
    const base = page(pageInput(stored(["1.3"])));
    if (base.result === null || !("contract_version" in base.result))
      return expect.unreachable("Expected contract 4.0");
    const category = base.result.categories[0];
    if (category === undefined) return expect.unreachable("Expected a category");
    // Plain words: the part of the score, without the base weight.
    expect(categoryNote({ ...category, state: "scored", weight: 35, share: 41.18 })).toBe(
      "Counts for 41% of the score",
    );
    expect(categoryNote({ ...category, state: "scored", weight: 35, share: 35 })).toBe(
      "Counts for 35% of the score",
    );
    // A decimal only when it is not zero.
    expect(lostPoints(50, "en")).toBe("-50 pts");
    expect(lostPoints(4.54, "en")).toBe("-4.5 pts");

    const html = render(base, null, "en");
    // Rescaled weights explanation shown when Agent interfaces does not apply (85 -> 100).
    expect(html).toContain("Scored category weights (85) rescale to 100 points.");
    // Unified /100 score format in JourneyStrip, ScoreComposition and ProfileFilter (no %A).
    expect(html).not.toMatch(/\d+%\s*<span[^>]*>[A-F]<\/span>/);
    expect(html).toContain("/100");
    // Points lost values carry units ("pts").
    expect(html).toContain("0 pts");
    // The journey shows the earned points of the step, not a tone.
    expect(html).toMatch(/data-journey-step="find"[^>]*data-state="scored"/);
  });

  it("omits empty fix step lists and empty additional findings sections", () => {
    const base = page(pageInput(stored(["1.2"])));
    if (base.result === null || !("contract_version" in base.result)) {
      return expect.unreachable("expected contract 4.0");
    }
    const [firstCategory, ...restCategories] = base.result.categories;
    if (firstCategory === undefined) {
      return expect.unreachable("expected a category");
    }
    const [firstCheckpoint, ...restCheckpoints] = firstCategory.checkpoints;
    if (firstCheckpoint === undefined) {
      return expect.unreachable("expected a checkpoint");
    }
    const withEmptyStepsAndNoPanels: ScanPage = {
      ...base,
      result: {
        ...base.result,
        access_gate: {
          ...base.result.access_gate,
          checkpoint:
            base.result.access_gate.checkpoint === null
              ? null
              : {
                  ...base.result.access_gate.checkpoint,
                  fix: { ...base.result.access_gate.checkpoint.fix, steps: [] },
                },
        },
        panels: [],
        categories: [
          {
            ...firstCategory,
            checkpoints: [
              {
                ...firstCheckpoint,
                recommendation: "Summary only fix.",
                fix: { ...firstCheckpoint.fix, summary: "Summary only fix.", steps: [] },
              },
              ...restCheckpoints.map((cp) => ({
                ...cp,
                fix: { ...cp.fix, steps: [] },
              })),
            ],
          },
          ...restCategories.map((cat) => ({
            ...cat,
            checkpoints: cat.checkpoints.map((cp) => ({
              ...cp,
              fix: { ...cp.fix, steps: [] },
            })),
          })),
        ],
      },
    };
    const emptyHtml = render(withEmptyStepsAndNoPanels);
    expect(emptyHtml).toContain("Summary only fix.");
    expect(emptyHtml).not.toContain("data-fix-steps");
    expect(emptyHtml).not.toContain("Signals we track, but never score");

    const populatedHtml = render(base);
    expect(populatedHtml).toContain("Signals we track, but never score");
    expect(populatedHtml).toContain("data-fix-steps");
  });

  it("keeps the next steps in one shrinkable column on a phone", () => {
    const html = render(page(pageInput(currentScan())));
    const nextSteps = html.split('id="next-steps"')[1] ?? "";
    expect(nextSteps).toContain('id="readiness-badge"');
    // An implicit grid column has the size `auto`, so the long line of the
    // badge code widens it past a 390 px viewport. `grid-cols-1` is
    // `minmax(0, 1fr)`: the code block then scrolls inside its own box.
    const grid = nextSteps.match(/<div class="([^"]*)"><section class="report-request-section"/u);
    expect(grid?.[1]?.split(" ")).toContain("grid-cols-1");
  });

  it("omits the agent panel on a zero-issue scan and puts the JSON link after the exports", () => {
    const clean = render(page(pageInput(stored([]))));
    const nextSteps = clean.split('id="next-steps"')[1] ?? "";
    expect(nextSteps).not.toContain('id="developer-remediation"');
    expect(nextSteps).not.toContain("<div/>");
    expect(nextSteps).not.toContain("<div></div>");
    expect(nextSteps.indexOf('id="report-exports"')).toBeLessThan(
      nextSteps.indexOf("Download the report as JSON"),
    );
    expect(nextSteps).toMatch(
      /href="\/api\/v2\/scans\/example\.com\/report\?locale=en"[^>]*>[\s\S]*?ph-download-simple-bold/,
    );
    expect(nextSteps).toMatch(
      /href="\/en\/scan\/example\.com\?export=prompt"[^>]*class="[^"]*\bmin-h-6\b/,
    );
  });

  it("marks the prompt and Markdown export links as nofollow", () => {
    const html = render(page(pageInput(stored([]))));
    const exportsSection = html.split('id="report-exports"')[1]?.split("</section>")[0] ?? "";
    expect(exportsSection).toMatch(
      /<a\b[^>]*href="\/en\/scan\/example\.com\?export=prompt"[^>]*rel="nofollow"|<a\b[^>]*rel="nofollow"[^>]*href="\/en\/scan\/example\.com\?export=prompt"/,
    );
    expect(exportsSection).toMatch(
      /<a\b[^>]*href="\/en\/scan\/example\.com\?export=markdown"[^>]*rel="nofollow"|<a\b[^>]*rel="nofollow"[^>]*href="\/en\/scan\/example\.com\?export=markdown"/,
    );
  });

  it("does not repeat Not applicable in the header of a non-interface category", () => {
    const base = page(pageInput(stored([])));
    if (base.result === null || !("contract_version" in base.result)) {
      return expect.unreachable("expected contract 4.0");
    }
    const model: ScanPage = {
      ...base,
      result: {
        ...base.result,
        categories: base.result.categories.map((cat) =>
          cat.id === "interaction"
            ? { ...cat, state: "not_applicable", percentage: null, grade: null }
            : cat,
        ),
      },
    };
    const html = details(model, null);
    const interactionSummary = html.split('id="cat-interaction"')[1]?.split("</summary>")[0] ?? "";
    expect(interactionSummary.match(/Not applicable/g)).toHaveLength(1);
  });
});

describe("text from a scanned site", () => {
  const html = render(page(pageInput(hostileScan())));

  it("renders markup as text", () => {
    expect(html).not.toContain("<script>alert(2)</script>");
    expect(html).not.toContain('<img src=x onerror="alert(1)">');
    expect(html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
  });

  it("links only http and https URLs", () => {
    for (const href of hrefs(html)) {
      expect(href.startsWith("javascript:")).toBe(false);
      expect(href.startsWith("data:")).toBe(false);
    }
    expect(html).toContain("https://example.org/fine");
  });

  it("shows control and bidi characters as escapes and bounds long values", () => {
    expect(html).not.toContain("‮");
    expect(html).not.toContain("\u0000");
    expect(html).toContain("\\u202E");
    expect(html).not.toContain(hostileText.long);
  });

  it("keeps a placeholder in a value as text", () => {
    expect(html).toContain("%{domain} and %{count}");
  });
});

describe("the head and the navigation of the scan page", () => {
  it("indexes a completed scan with a score and gives it the JSON-LD of Phoenix", () => {
    const head = scanHead("isagentready", "en", page(pageInput(currentScan())));
    expect(head.seo.robots).toBeUndefined();
    expect(head.seo.url).toBe("https://isagentready.com/en/scan/example.com");
    expect(head.seo.ogImage).toContain("/og/scan/example.com?scan_id=");
    expect(head.seo.ogImage).not.toContain("site=");
    expect(head.seo.jsonLd).toHaveLength(2);
  });

  it("asks WebMCP Audit for the card with the Agent interfaces score", () => {
    const head = scanHead("webmcpaudit", "en", page(pageInput(currentScan())));
    expect(head.seo.ogImage).toMatch(
      new RegExp(
        `^https://webmcpaudit\\.com/og/scan/example\\.com\\?scan_id=[^&]+&site=webmcpaudit&v=${OG_CARD_VERSION}$`,
      ),
    );
  });

  it("does not index a running, failed or snapshot-less state", () => {
    const head = scanHead("isagentready", "en", page(pageInput(null)));
    expect(head.seo.robots).toBe("noindex, follow");
    expect(head.seo.title).toBe("example.com - Scan in progress");
    expect(head.seo.ogImage).toBeUndefined();
    for (const status of ["running", "failed"] as const) {
      const base = page(pageInput(currentScan()));
      const model: ScanPage = { ...base, scan: { ...base.scan, status } };
      expect(scanHead("isagentready", "en", model).seo.ogImage).toBeUndefined();
    }
  });

  it("gives a completed scan without a readable report no OG image of its own", () => {
    const base = page(pageInput(currentScan()));
    const model: ScanPage = { ...base, result: null };
    for (const site of ["isagentready", "webmcpaudit"] as const) {
      const head = scanHead(site, "en", model);
      expect(head.seo.title).toBe("example.com - Score unavailable");
      expect(head.seo.ogImage).toBeUndefined();
    }
  });

  it("gives a snapshot its own canonical URL and a snapshot crumb", () => {
    const model = page(pageInput(currentScan(), { snapshot: true }));
    const head = scanHead("isagentready", "nl", model);
    expect(head.seo.url).toBe(
      `https://isagentready.com/nl/scan/example.com/snapshots/${model.scan.id}`,
    );
    expect(JSON.stringify(head.seo.jsonLd[0])).toContain("Snapshot");
  });

  it("gives a domain without a scan the status head of the domain", () => {
    const head = noScanHead("isagentready", "en", "none.example");
    expect(head.pageTitle).toBe("none.example - AI Readiness");
    expect(head.seo.title).toBe("none.example - Scan status");
    expect(head.seo.url).toBe("https://isagentready.com/en/scan/none.example");
    expect(head.seo.robots).toBe("noindex, follow");
  });

  it("parses the path forms of Phoenix", () => {
    expect(parseScanPath("example.com")).toEqual({ kind: "latest", domain: "example.com" });
    expect(
      parseScanPath("example.com/snapshots/0f3c1a52-7d6e-4b8a-9c2d-1e5f6a7b8c90"),
    ).toMatchObject({ kind: "snapshot" });
    expect(parseScanPath("example.com/snapshots/nope")).toEqual({ kind: "invalid" });
    expect(parseScanPath("example.com/history")).toEqual({ kind: "invalid" });
    expect(parseScanPath("")).toEqual({ kind: "invalid" });
    // Phoenix takes the host of a URL in the path (`normalize_domain/1`).
    expect(parseScanPath("https://www.result.example/some/page")).toEqual({
      kind: "latest",
      domain: "www.result.example",
    });
  });

  it("sets the scan headline of the navigation", () => {
    expect(scanNav(page(pageInput(currentScan())))).toMatchObject({
      scanStatus: "complete",
      webMcp: "scan",
    });
    expect(scanNav(page(pageInput(null)))).toMatchObject({ scanStatus: "queued" });
  });
});

describe("progressAnnouncement", () => {
  const step = (label: string, status: string): { label: string; status: string } => ({
    label,
    status,
  });

  it("announces nothing for the first state and for a state without a step change", () => {
    const steps = [step("Access and discovery", "active"), step("Interaction", "pending")];
    expect(progressAnnouncement(null, steps)).toBeNull();
    expect(progressAnnouncement(steps, [...steps])).toBeNull();
  });

  it("announces each step that changes its status, in the order of the list", () => {
    const before = [
      step("Access and discovery", "pending"),
      step("Readable content", "active"),
      step("Interaction", "pending"),
    ];
    const after = [
      step("Access and discovery", "pending"),
      step("Readable content", "done"),
      step("Interaction", "active"),
    ];
    expect(progressAnnouncement(before, after)).toBe(
      "Readable content: Done. Interaction: Running",
    );
    expect(progressAnnouncement(after, [...after.slice(0, 2), step("Interaction", "error")])).toBe(
      "Interaction: Failed",
    );
  });

  it("does not announce a step that goes back to waiting", () => {
    const before = [step("Readable content", "active"), step("Interaction", "active")];
    const after = [step("Readable content", "active"), step("Interaction", "pending")];
    expect(progressAnnouncement(before, after)).toBeNull();
  });

  it("announces the step status in Dutch on a Dutch page", async () => {
    const text = await paraglideMiddleware(
      new Request("https://isagentready.com/nl/scan/example.com"),
      () =>
        new Response(
          JSON.stringify(
            ["done", "error", "active"].map((status) =>
              progressAnnouncement([step("Interactie", "pending")], [step("Interactie", status)]),
            ),
          ),
        ),
    ).then((res) => res.json());
    expect(text).toEqual(["Interactie: Klaar", "Interactie: Mislukt", "Interactie: Bezig"]);
  });
});

describe("progressSteps after a reconnect", () => {
  // The hub sends only its latest state, so the client can miss the end of a checker.
  const progress = (
    checker: string | null,
    steps: Readonly<Record<string, string>>,
  ): Parameters<typeof progressSteps>[0] => ({
    phase: "running",
    checker,
    message: null,
    percent: 50,
    queuePosition: 0,
    error: null,
    steps,
    polling: false,
  });
  const statuses = (
    input: Parameters<typeof progressSteps>[0],
    set: Parameters<typeof progressSteps>[1],
  ): ReadonlyArray<readonly [string, string]> =>
    progressSteps(input, set).map((step) => [step.label, step.status] as const);

  it("shows the step of the current checker as running in a 2027-01 scan", () => {
    expect(
      statuses(
        progress("agent_protocols", { structured_data: "active", agent_protocols: "active" }),
        "site",
      ),
    ).toEqual([
      ["Access and discovery", "pending"],
      ["Readable content", "pending"],
      ["Interaction", "pending"],
      ["Agent interfaces", "active"],
    ]);
  });

  it("keeps one running step in a 2027-01 scan without a current checker", () => {
    expect(
      statuses(progress(null, { structured_data: "done", semantics: "active" }), "site"),
    ).toEqual([
      ["Access and discovery", "pending"],
      ["Readable content", "active"],
      ["Interaction", "pending"],
      ["Agent interfaces", "pending"],
    ]);
  });

  it("shows no stale running step and no false success in a legacy scan", () => {
    expect(
      statuses(progress("semantics", { structured_data: "active", semantics: "active" }), "legacy"),
    ).toEqual([
      ["AI Content Discovery", "pending"],
      ["AI Search Signals", "pending"],
      ["Content & Semantics", "active"],
      ["Agent Protocols", "pending"],
      ["Security & Trust", "pending"],
      ["AI Training Exposure", "pending"],
    ]);
    // A reconnect at the result of a later checker: no step runs.
    expect(
      statuses(
        progress("training_exposure", { discovery: "active", training_exposure: "error" }),
        "legacy",
      ),
    ).toEqual([
      ["AI Content Discovery", "pending"],
      ["AI Search Signals", "pending"],
      ["Content & Semantics", "pending"],
      ["Agent Protocols", "pending"],
      ["Security & Trust", "pending"],
      ["AI Training Exposure", "error"],
    ]);
  });
});

describe("the head of a report older than contract 4.0 on WebMCP Audit", () => {
  it("shows no score in the title, the rating and the navigation when the page shows none", () => {
    const model = page(pageInput(olderScan(), { site: "webmcpaudit" }));
    const result = model.result !== null && "headline" in model.result ? model.result : null;
    expect(result?.overall_score).toBeNull();
    const head = scanHead("webmcpaudit", "en", model);
    expect(head.pageTitle).not.toContain("70");
    expect(JSON.stringify(head.seo.jsonLd)).not.toContain("ratingValue");
    expect(scanNav(model, "webmcpaudit").scanScore).toBeUndefined();
  });

  it("shows the Agent interfaces score of the page in the title, the rating and the navigation", () => {
    const model = page(pageInput(apiScan(), { site: "webmcpaudit" }));
    const result = model.result !== null && "headline" in model.result ? model.result : null;
    const score = result?.overall_score ?? null;
    expect(score).not.toBeNull();
    expect(score).not.toBe(result?.headline.score);
    const head = scanHead("webmcpaudit", "en", model);
    expect(head.pageTitle).toContain(`${score}/100`);
    expect(JSON.stringify(head.seo.jsonLd)).toContain(`"ratingValue":${score}`);
    expect(scanNav(model, "webmcpaudit").scanScore).toBe(score);
  });
});

describe("the OG image URL", () => {
  // A pinned card is immutable for a year: a new card version needs a new URL.
  it("names the card version, so a new version reaches the caches", () => {
    const model = page(pageInput(olderScan(), { site: "webmcpaudit" }));
    expect(scanHead("webmcpaudit", "en", model).seo.ogImage).toBe(
      `https://webmcpaudit.com/og/scan/example.com?scan_id=${model.scan.id}&site=webmcpaudit&v=${OG_CARD_VERSION}`,
    );
  });
});
