// @vitest-environment happy-dom
/**
 * Request helpers, head metadata, server HTML and client stage-tab switching
 * for the benchmark research pages.
 */
import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { benchmarkHead } from "../src/pages/benchmark-head.ts";
import { BenchmarkRouteView } from "../src/pages/benchmark-page.tsx";
import { benchmarkApiPath, benchmarkRequest } from "../src/server/benchmark-request.ts";
import { defaultShellConfig } from "../src/shell/context.ts";

const sampleReport = (overrides: Partial<BenchmarkReportView> = {}): BenchmarkReportView => ({
  state: "report",
  version: "2026-h2-public-v1",
  methodologyVersion: "2026-08-12",
  cohortVersion: "2026-h2-public-v1-cohort",
  analysisVersion: "1",
  selectionCutoff: "2026-07-01T00:00:00Z",
  publishedAt: "2026-07-03T01:00:00.000Z",
  cohortMembers: 78,
  completedScans: 70,
  actualWindowStart: "2026-07-03T00:00:00.000Z",
  actualWindowEnd: "2026-07-03T01:00:00.000Z",
  selectionAlgorithm: "sha256-domain-seed-v1",
  samplingFrame: "eligible_previously_submitted_public_sites",
  scoreBins: [
    { label: "0-19", value: 5 },
    { label: "80-100", value: 20 },
  ],
  limitations: ["self_selection", "rescan_attrition", "fixed_sample_not_whole_web"],
  attritionRows: [
    { key: "completed", value: "70" },
    { key: "failed", value: "8" },
  ],
  reasonRows: [{ key: "scan_failed", value: "8" }],
  stratumRows: [{ stratum: "tech", requested: 50, actual: 48, eligible: 120 }],
  checkpointGroups: [
    {
      id: "find",
      rows: [
        {
          id: "1.1",
          name: "robots.txt",
          arIds: ["AR-FIND-01"],
          path: "/en/methodology/checkpoints/ia.robots-txt",
          stage: "find",
          rates: {
            pass: { count: "3", rate: "75%" },
            partial: { count: "0", rate: "0%" },
            fail: { count: "1", rate: "25%" },
            skip: { count: "0", rate: "0%" },
          },
        },
      ],
    },
    { id: "read", rows: [] },
    {
      id: "act",
      rows: [
        {
          id: "4.3",
          name: "MCP endpoint",
          arIds: ["AR-READ-06"],
          path: "/en/methodology/checkpoints/ia.mcp-endpoint",
          stage: "act",
          rates: {
            pass: { count: "1", rate: "25%" },
            partial: { count: "0", rate: "0%" },
            fail: { count: "3", rate: "75%" },
            skip: { count: "0", rate: "0%" },
          },
        },
      ],
    },
  ],
  ...overrides,
});

const match = (locale: "en" | "nl", pathname: string) => ({
  context: { locale, shell: defaultShellConfig },
  pathname,
});

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);

afterEach(() => {
  activeLocale = "en";
});

describe("benchmarkRequest and benchmarkApiPath", () => {
  it("normalizes locale, bounds long versions and encodes segments", () => {
    expect(benchmarkRequest({ locale: "de", version: null })).toEqual({
      locale: "en",
      version: null,
    });
    expect(benchmarkRequest({ locale: "nl", version: "x".repeat(500) }).version).toHaveLength(129);
    expect(benchmarkApiPath({ locale: "en", version: null })).toBe(
      "/pages/en/benchmarks/state-of-agent-ready-web",
    );
    expect(benchmarkApiPath({ locale: "nl", version: "a/b?c=1" })).toBe(
      "/pages/nl/benchmarks/state-of-agent-ready-web/a%2Fb%3Fc%3D1",
    );
  });

  it("preserves a blank version string so the API returns 404 instead of the latest report", () => {
    const parsed = benchmarkRequest({ locale: "en", version: "   " });
    expect(parsed.version).toBe("   ");
    expect(benchmarkApiPath(parsed)).toBe(
      "/pages/en/benchmarks/state-of-agent-ready-web/%20%20%20",
    );
  });
});

describe("benchmarkHead", () => {
  it("sets empty-state SEO metadata and canonical URL", () => {
    const head = benchmarkHead(match("en", "/en/research/state-of-agent-ready-web"), {
      kind: "empty",
    });
    expect(head.links).toContainEqual(
      expect.objectContaining({
        rel: "canonical",
        href: "https://isagentready.com/en/research/state-of-agent-ready-web",
      }),
    );
    expect(head.meta).toContainEqual({
      name: "description",
      content: "Independent research on how ready the public web is for agents.",
    });
  });

  it("canonicalizes published reports to the immutable version URL with safe JSON-LD", () => {
    const report = sampleReport({ version: '2026"</script>' });
    const head = benchmarkHead(match("en", "/en/research/state-of-agent-ready-web"), {
      kind: "report",
      report,
    });
    expect(head.links).toContainEqual(
      expect.objectContaining({
        rel: "canonical",
        href: "https://isagentready.com/en/research/state-of-agent-ready-web/2026%22%3C%2Fscript%3E",
      }),
    );
    const scripts = JSON.stringify(head.scripts);
    expect(scripts).toContain("Report");
    expect(scripts).toContain("BreadcrumbList");
    expect(scripts).not.toContain("</script>");
  });

  it("marks unavailable responses noindex", () => {
    const head = benchmarkHead(match("en", "/en/research/state-of-agent-ready-web"), {
      kind: "unavailable",
    });
    expect(head.meta).toContainEqual({ name: "robots", content: "noindex, nofollow" });
  });
});

describe("BenchmarkRouteView", () => {
  it("renders the empty state with editorial heading and rankings link", () => {
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "empty" }}
      />,
    );
    expect(html).toContain("State of the Agent-Ready Web");
    expect(html).toContain("The latest research report is not available yet.");
    expect(html).toContain('href="/en/rankings"');
    expect(html).toContain("Explore current rankings");
    expect(html).toMatch(
      /<h2 class="[^"]*text-editorial-heading[^"]*">Research report coming soon/,
    );
    expect(html).not.toMatch(/<h3 class="[^"]*text-display[^"]*">Research report coming soon/);
  });

  it("renders persisted report tables, localized limitations, and stage tabs in en and nl", () => {
    const report = sampleReport();
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "report", report }}
      />,
    );
    expect(html).toContain("not an estimate of all websites");
    expect(html).toContain(report.version);
    expect(html).toContain(`/en/research/state-of-agent-ready-web/${report.version}`);
    expect(html).toContain("Failed and unavailable rescans remain in the cohort denominator.");
    expect(html).not.toContain("fixed_sample_not_whole_web");
    expect(html).toContain("data-research-table-scroll");
    expect(html).toContain("data-research-table");
    expect(html).toContain('id="benchmark-profile-distribution"');
    expect(html).toContain('href="/en/methodology/checkpoints/ia.robots-txt"');
    expect(html).toContain("AR-READ-06");
    expect(html).not.toContain('id="browser-results-title"');
    expect(html).not.toContain("Browser-task results");

    activeLocale = "nl";
    const nlHtml = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("nl", `/nl/research/state-of-agent-ready-web/${report.version}`).context}
        loaded={{ kind: "report", report }}
      />,
    );
    expect(nlHtml).toContain("Staat van het agentklare web");
    expect(nlHtml).toContain("geen schatting van alle websites");
    expect(nlHtml).not.toContain("fixed_sample_not_whole_web");
  });

  it("hides checkpoint sections when empty", () => {
    const report = sampleReport({
      checkpointGroups: [
        { id: "find", rows: [] },
        { id: "read", rows: [] },
        { id: "act", rows: [] },
      ],
      reasonRows: [],
    });
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web/v1").context}
        loaded={{ kind: "report", report }}
      />,
    );
    expect(html).not.toContain('id="research-stage-tabs"');
    expect(html).not.toContain('id="checkpoints-title"');
  });

  it("switches checkpoint stage tab panels on click", ({ onTestFinished }) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    onTestFinished(() => {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    });
    act(() =>
      root.render(
        <BenchmarkRouteView
          context={match("en", "/en/research/state-of-agent-ready-web/2026-h2-public-v1").context}
          loaded={{ kind: "report", report: sampleReport() }}
        />,
      ),
    );
    const findPanel = container.querySelector("#research-stage-tabs-panel-find");
    const actPanel = container.querySelector("#research-stage-tabs-panel-act");
    expect(findPanel?.hasAttribute("hidden")).toBe(false);
    expect(actPanel?.hasAttribute("hidden")).toBe(true);
    act(() =>
      container
        .querySelector<HTMLButtonElement>('#research-stage-tabs [data-value="act"]')
        ?.click(),
    );
    expect(findPanel?.hasAttribute("hidden")).toBe(true);
    expect(actPanel?.hasAttribute("hidden")).toBe(false);
  });

  it("renders the unavailable alert card on load failure", () => {
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "unavailable" }}
      />,
    );
    expect(html).toContain("Could not load the research report");
  });

  it("renders prototype-property limitation codes as plain text without throwing", () => {
    const report = sampleReport({
      limitations: ["hasOwnProperty", "__proto__", "toString", "custom_limit"],
    });
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web/v1").context}
        loaded={{ kind: "report", report }}
      />,
    );
    expect(html).toContain("<li>hasOwnProperty</li>");
    expect(html).toContain("<li>__proto__</li>");
    expect(html).toContain("<li>toString</li>");
    expect(html).toContain("<li>custom_limit</li>");
    expect(html).not.toContain("[object Undefined]");
  });

  it("styles metadata labels and wraps long values, and uses TextLink for the permanent URL", () => {
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "report", report: sampleReport() }}
      />,
    );
    expect(html).toContain('<dt class="text-xs font-medium text-base-content/65">');
    expect(html).toContain('<dd class="mt-1 font-semibold break-words">');
    const permanentLink = html.split("Permanent report URL")[0]?.split("<a ").at(-1) ?? "";
    expect(permanentLink).toContain("focus-visible:outline-2");
  });

  it("frames report sections in cards, right-aligns tabular counts and links methodology on empty state", () => {
    const emptyHtml = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "empty" }}
      />,
    );
    expect(emptyHtml).toContain('href="/en/methodology"');
    expect(emptyHtml).toContain("Read the methodology");

    const reportHtml = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "report", report: sampleReport() }}
      />,
    );
    expect(reportHtml).toContain("surface-default");
    expect(reportHtml).toContain("text-right tabular-nums");
    expect(reportHtml).toContain("bg-success");
    expect(reportHtml).toContain("bg-warning");
    expect(reportHtml).toContain("bg-error");
  });
});
