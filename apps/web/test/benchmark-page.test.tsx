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
import { ticksOf } from "../src/pages/benchmark/chart-scale.ts";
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

const reportDocument = (report: BenchmarkReportView): Document =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "report", report }}
      />,
    ),
    "text/html",
  );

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
    const page = new DOMParser().parseFromString(html, "text/html");
    expect(page.querySelector("h1")?.textContent).toBe("State of the Agent-Ready Web");
    expect(html).toContain("The latest research report is not available yet.");
    expect(html).toContain('href="/en/rankings"');
    expect(html).toContain("Explore current rankings");
    expect(html).toMatch(/<h2[^>]*>Research report coming soon/);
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

  it("shows each provenance field and links the permanent URL", () => {
    const document = reportDocument(sampleReport());
    const metadata = document.querySelector('[aria-labelledby="report-metadata-title"]');
    const values = [...(metadata?.querySelectorAll("dl > div") ?? [])].map((row) => [
      row.querySelector("dt")?.textContent,
      row.querySelector("dd")?.textContent,
    ]);
    expect(values).toEqual([
      ["Cohort", "78 members, 70 completed"],
      ["Methodology", "2026-08-12"],
      ["Rescan window", "3 Jul 2026"],
      [
        "Sample",
        "2026-h2-public-v1 edition sample: eligible previously submitted public sites, sha256-domain-seed-v1",
      ],
      ["Selection cutoff", "1 Jul 2026"],
      ["Versions", "Report 2026-h2-public-v1, cohort 2026-h2-public-v1-cohort, analysis 1"],
      ["Published", "3 Jul 2026"],
    ]);
    const permanent = metadata?.querySelector('a[href$="/2026-h2-public-v1"]');
    expect(permanent?.textContent).toBe("Permanent report URL");
    expect(permanent?.className).toContain("focus-visible:outline-2");
  });

  it("drops the year from the first day of a window in one year, and keeps it across two years", () => {
    const rescanWindow = (start: string, end: string): string => {
      const document = reportDocument(
        sampleReport({ actualWindowStart: start, actualWindowEnd: end }),
      );
      return [...document.querySelectorAll("dt")]
        .filter((term) => term.textContent === "Rescan window")
        .map((term) => term.nextElementSibling?.textContent ?? "")
        .join("");
    };
    expect(rescanWindow("2026-11-01T00:00:00Z", "2026-12-15T00:00:00Z")).toBe(
      "1 Nov to 15 Dec 2026",
    );
    expect(rescanWindow("2026-12-28T00:00:00Z", "2027-01-04T00:00:00Z")).toBe(
      "28 Dec 2026 to 4 Jan 2027",
    );
  });

  it("derives the scored sites and the shares from the stored counts", () => {
    const document = reportDocument(sampleReport());
    const funnel = document.querySelector('[aria-labelledby="funnel-title"]')?.textContent;
    expect(funnel).toContain("Cohort members78100%Selected from 120 eligible sites");
    expect(funnel).toContain("Completed scans7090%8 failed or unavailable");
    expect(funnel).toContain("Scored2532%45 completed scans have no score");
    const attrition = document.querySelector('[aria-labelledby="attrition-title"]');
    expect([...(attrition?.querySelectorAll("tr") ?? [])].map((row) => row.textContent)).toEqual([
      "OutcomeSitesOf cohort",
      "completed7089.7%",
      "failed810.3%",
      "Cohort members78100%",
    ]);
  });

  it("shows no number for a value that the report does not have", () => {
    const document = reportDocument(
      sampleReport({
        cohortMembers: null,
        completedScans: null,
        scoreBins: [],
        stratumRows: [],
        attritionRows: [],
        reasonRows: [],
      }),
    );
    expect(document.querySelector("#funnel-title")).toBeNull();
    expect(document.querySelector("#benchmark-profile-distribution")).toBeNull();
    expect(document.querySelector("#sampling-title")).toBeNull();
    expect(document.querySelector("#attrition-title")).toBeNull();
    expect(document.body.textContent).not.toMatch(/NaN|Reached a score/);
  });

  it("marks an industry with too few eligible sites", () => {
    const sampling = reportDocument(sampleReport()).querySelector(
      '[aria-labelledby="sampling-title"]',
    );
    expect(sampling?.textContent).toContain("1 industry had fewer eligible sites than requested.");
    expect(sampling?.querySelector("td strong")?.textContent).toBe("48");
  });

  it("sorts the checkpoints on passes and shows the count with each rate", () => {
    const [find] = sampleReport().checkpointGroups;
    const base = find?.rows[0];
    const rows =
      base === undefined
        ? []
        : [
            base,
            {
              ...base,
              id: "x.unknown",
              name: "Unknown",
              path: null,
              rates: {
                ...base.rates,
                pass: { count: "40", rate: "98%" },
              },
            },
          ];
    const document = reportDocument(sampleReport({ checkpointGroups: [{ id: "find", rows }] }));
    const shown = [...document.querySelectorAll("[data-checkpoint-row]")];
    expect(shown.map((row) => row.getAttribute("data-checkpoint-row"))).toEqual([
      "x.unknown",
      "1.1",
    ]);
    expect(shown[0]?.querySelector('[data-status="pass"]')?.textContent).toBe("98%40");
    expect(shown[0]?.querySelector("a")).toBeNull();
    expect(shown[1]?.textContent).toContain("ia.robots-txtAR-FIND-01");
  });

  it("links the rankings and the methodology in the empty state", () => {
    const html = renderToStaticMarkup(
      <BenchmarkRouteView
        context={match("en", "/en/research/state-of-agent-ready-web").context}
        loaded={{ kind: "empty" }}
      />,
    );
    expect(html).toContain('href="/en/methodology"');
    expect(html).toContain("Read the methodology");
  });
});

describe("ticksOf", () => {
  it.each([
    [549, [0, 150, 300, 450, 600]],
    [5, [0, 2, 4, 6, 8]],
    [0, [0, 1, 2, 3, 4]],
    [4000, [0, 1000, 2000, 3000, 4000]],
  ])("fits %i in four round steps", (max, ticks) => {
    expect(ticksOf(max)).toEqual(ticks);
  });
});
