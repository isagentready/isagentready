import { paraglideMiddleware } from "@isagentready/i18n/server";
import type {
  ComparePending,
  CompareResult,
  CompareSelect,
  CompareView,
  SideResult,
} from "@isagentready/rankings-page/compare-model";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { CompareLoadView } from "../src/pages/compare-page.tsx";
import { compareHead } from "../src/pages/compare-route.ts";
import { defaultShellConfig } from "../src/shell/context.ts";

const side = (domain: string, fields: Partial<SideResult>): SideResult => ({
  domain,
  score: null,
  grade: null,
  methodologyVersion: "2027-01",
  segments: [],
  stages: [],
  waf: null,
  ...fields,
});

const view = (fields: Partial<CompareResult>): CompareResult => ({
  state: "compare",
  a: side("blocked.example", { outcome: "not_measurable", outcomeReason: "access_challenge" }),
  b: side("incomplete.example", { outcome: "incomplete", outcomeReason: "contract_violation" }),
  comparable: false,
  reason: "score_unavailable",
  methodologyVersion: null,
  wins: { a: 0, b: 0, tied: 0 },
  categories: [],
  profiles: [],
  ...fields,
});

const renderView = async (current: CompareView, locale: "en" | "nl", pathname?: string) => {
  const path =
    pathname ??
    (current.state === "select"
      ? `/${locale}/compare`
      : `/${locale}/compare/${current.a.domain}/${current.b.domain}`);
  const match = {
    context: { locale, shell: defaultShellConfig },
    pathname: path,
  };
  const load = { kind: "view", view: current } as const;
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [match.pathname] }),
  });
  const response = await paraglideMiddleware(
    new Request(`https://example.com${match.pathname}`),
    () =>
      new Response(
        renderToStaticMarkup(
          <RouterContextProvider router={router}>
            <CompareLoadView context={match.context} loaded={load} />
          </RouterContextProvider>,
        ),
      ),
  );
  return { html: await response.text(), head: compareHead(match, load) };
};

const render = (pair: CompareResult, locale: "en" | "nl") => renderView(pair, locale);

describe("the compare page", () => {
  it("explains both outcomes in Dutch when neither site has a score", async () => {
    const { html } = await render(view({}), "nl");
    expect(html).toContain("Niet meetbaar");
    expect(html).toContain("De website toonde een toegangscontrole.");
    expect(html).toContain("De scan bevatte ongeldige meetgegevens.");
    expect(html).toContain("Onvolledige scan<");
    expect(html).not.toContain('id="compare-verdict"');
  });

  it("describes the headline scores in the verdict and the page description", async () => {
    const pair = view({
      a: side("first.example", { score: 70, grade: "C", outcome: "scored" }),
      b: side("second.example", { score: 50, grade: "D", outcome: "scored" }),
      comparable: true,
      reason: null,
      bands: [
        { id: "mid", label: "C", min: 60, max: 74, tone: "orange" },
        { id: "low", label: "D-F", min: 0, max: 59, tone: "red" },
      ],
      methodologyVersion: "2027-01",
    });
    const { html, head } = await render(pair, "en");
    expect(html).toContain('id="compare-verdict"');
    expect(html).toContain("first.example scored 70/100");
    expect(head.meta).toContainEqual(
      expect.objectContaining({
        name: "description",
        content: expect.stringContaining("second.example scored 50/100"),
      }),
    );
    expect(html).toContain("&quot;band&quot;:&quot;orange&quot;");
    expect(html).toContain("&quot;band&quot;:&quot;red&quot;");
  });

  const scored = (a: number, b: number, fields: Partial<CompareResult> = {}): CompareResult =>
    view({
      a: side("first.example", { score: a, grade: "C", outcome: "scored" }),
      b: side("second.example", { score: b, grade: "D", outcome: "scored" }),
      comparable: true,
      reason: null,
      methodologyVersion: "2027-01",
      ...fields,
    });

  it("shows a neutral primary trophy and the difference in points for either leader", async () => {
    const { html } = await render(scored(70, 50), "en");
    const verdict = html.split('id="compare-verdict"')[1] ?? "";
    expect(verdict).toContain("ph-trophy-bold text-primary");
    expect(verdict).toContain("bg-primary/15");
    expect(verdict).toContain("first.example leads overall");
    expect(verdict).toContain(
      "first.example scored 70/100 and second.example scored 50/100 under methodology 2027-01, a difference of 20 points.",
    );
    const behind = (await render(scored(40, 75), "en")).html.split('id="compare-verdict"')[1] ?? "";
    expect(behind).toContain("ph-trophy-bold text-primary");
    expect(behind).not.toContain("text-error");
    expect(behind).toContain("second.example scored 75/100 and first.example scored 40/100");
    expect(behind).toContain("a difference of 35 points");
    const nl = (await render(scored(70, 50), "nl")).html;
    expect(nl).toContain("een verschil van 20 punten");
  });

  it("shows the equals icon and both scores for a tie", async () => {
    const { html } = await render(scored(60, 60), "en");
    const verdict = html.split('id="compare-verdict"')[1] ?? "";
    expect(verdict).toContain("ph-equals-bold");
    expect(verdict).not.toContain("ph-trophy-bold");
    expect(verdict).toContain("Both websites scored 60/100 under methodology 2027-01.");
  });

  it("gives each category of methodology 2027-01 its own icon", async () => {
    const pair = (id: string, label: string) => ({
      id,
      slug: id.replaceAll("_", "-"),
      label,
      weight: 15,
      a: 80,
      b: 70,
      checkpoints: [],
    });
    const { html } = await render(
      scored(70, 50, {
        categories: [
          pair("access_discovery", "Access and discovery"),
          pair("readable_content", "Readable content"),
          pair("interaction", "Interaction"),
          pair("agent_interfaces", "Agent interfaces"),
        ],
      }),
      "en",
    );
    const icon = (label: string): string =>
      new RegExp(
        `class="size-5 shrink-0 ([^"]*)" aria-hidden="true"></span><h3[^>]*>${label}</h3>`,
      ).exec(html)?.[1] ?? "";
    const icons = [
      "Access and discovery",
      "Readable content",
      "Interaction",
      "Agent interfaces",
    ].map(icon);
    expect(icons).toEqual([
      "ph-magnifying-glass-duotone",
      "ph-tree-structure-duotone",
      "ph-cursor-click-duotone",
      "ph-plugs-connected-duotone",
    ]);
    expect(html).not.toContain("ph-brackets-curly-duotone");
  });

  it("indexes the clean compare form and marks form errors and pending scans noindex", async () => {
    const clean: CompareSelect = {
      state: "select",
      domainA: "",
      domainB: "",
      errorA: null,
      errorB: null,
    };
    const invalid: CompareSelect = {
      state: "select",
      domainA: "bad",
      domainB: "",
      errorA: "Please enter a valid domain",
      errorB: null,
    };
    const prefilled: CompareSelect = {
      state: "select",
      domainA: "first.example",
      domainB: "",
      errorA: null,
      errorB: null,
    };
    const pending: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "completed" },
      b: { domain: "second.example", status: "none" },
    };
    expect((await renderView(clean, "en")).head.meta).toContainEqual({
      name: "robots",
      content: "index, follow",
    });
    expect((await renderView(invalid, "en")).head.meta).toContainEqual({
      name: "robots",
      content: "noindex, follow",
    });
    expect((await renderView(prefilled, "en")).head.meta).toContainEqual({
      name: "robots",
      content: "noindex, follow",
    });
    expect((await renderView(pending, "en")).head.meta).toContainEqual({
      name: "robots",
      content: "noindex, follow",
    });
  });

  it("does not show Scanning in the hero when no scan is running", async () => {
    const unscanned: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "completed" },
      b: { domain: "second.example", status: "none" },
    };
    const { html: unscannedHtml } = await renderView(unscanned, "en");
    expect(unscannedHtml).toContain("first.example vs second.example");
    expect(unscannedHtml).not.toContain(">Scanning<");

    const failed: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "failed" },
      b: { domain: "second.example", status: "completed" },
    };
    const { html: failedHtml } = await renderView(failed, "en");
    expect(failedHtml).toContain("Scan failed");
    expect(failedHtml).not.toContain(">Scanning<");
    expect(failedHtml).toContain("btn-outline");

    const running: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "running" },
      b: { domain: "second.example", status: "completed" },
    };
    const { html: runningHtml } = await renderView(running, "en");
    expect(runningHtml).toContain("Scanning");
  });

  it("wraps long domains on mobile, labels profile columns, localizes checkpoint status and keeps focus and contrast", async () => {
    const pair = scored(90, 80, {
      a: side("very-long-subdomain.christianbarbosa.com.br", {
        score: 90,
        grade: "A",
        outcome: "scored",
      }),
      b: side("another-long-domain.example.org", {
        score: 80,
        grade: "B",
        outcome: "scored",
      }),
      profiles: [
        {
          label: "AI search visibility",
          a: { kind: "score", score: 90 },
          b: { kind: "not_applicable" },
        },
      ],
      categories: [
        {
          id: "access_discovery",
          slug: "access-discovery",
          label: "Access and discovery",
          weight: 35,
          a: 90,
          b: 80,
          checkpoints: [
            {
              id: "1.1",
              name: "robots.txt",
              chip: null,
              a: { status: "pass", score: 10, maxScore: 10, details: null, caveat: null },
              b: { status: "skip", score: null, maxScore: null, details: null, caveat: null },
            },
          ],
        },
      ],
    });
    const { html } = await render(pair, "nl");
    // H1 wraps long domains cleanly on 390px screens.
    expect(html).toMatch(/<h1[^>]*break-words/);
    // SideHeader constrains width so truncate works on mobile.
    expect(html).toContain("max-w-full min-w-0 items-center gap-3");
    // Readiness profiles shows domain column headers.
    const profiles = html.split('id="compare-profiles"')[1]?.split("</details>")[0] ?? "";
    expect(profiles).toContain("very-long-subdomain.christianbarbosa.com.br");
    expect(profiles).toContain("another-long-domain.example.org");
    // Checkpoint status for screen readers is localized in Dutch and meets /65 contrast floor.
    expect(html).toContain('<span class="sr-only">Geslaagd </span>');
    expect(html).toContain('<span class="sr-only">Overgeslagen </span>');
    expect(html).not.toContain('<span class="sr-only">pass </span>');
    expect(html).not.toContain("text-base-content/40");
    // Category checkpoint toggle has visible keyboard focus ring.
    const results = html.split('id="compare-results"')[1] ?? "";
    expect(results).toMatch(/<summary[^>]*focus-visible:outline-2/);

    // Non-comparable outcome reason uses muted small styling instead of bare <p>.
    const { html: blockedHtml } = await render(view({}), "en");
    expect(blockedHtml).not.toContain("<p>The site presented an access challenge.</p>");
    expect(blockedHtml).toMatch(
      /<p class="[^"]*text-xs[^"]*text-base-content\/65[^"]*">The site presented an access challenge\.<\/p>/,
    );
  });

  it("shows visible form labels, pending status badges, directional lead arrows and back navigation", async () => {
    const formState: CompareSelect = {
      state: "select",
      domainA: "",
      domainB: "",
      errorA: null,
      errorB: null,
    };
    const { html: formHtml } = await renderView(formState, "en");
    // Website A and B labels are visible, not hidden with sr-only.
    expect(formHtml).toMatch(/<label[^>]*for="compare-domain-a"[^>]*>Website A<\/label>/);
    expect(formHtml).not.toMatch(/<label[^>]*for="compare-domain-a"[^>]*sr-only/);

    const running: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "running" },
      b: { domain: "second.example", status: "failed" },
    };
    const { html: pendingHtml } = await renderView(running, "en");
    expect(pendingHtml).toContain("ph-spinner-gap animate-spin");
    expect(pendingHtml).toContain('href="/en/compare"');
    expect(pendingHtml).toMatch(/<h1[^>]*break-words/);
    expect((pendingHtml.match(/Scanning\.\.\./g) ?? []).length).toBe(1);

    const pair = scored(70, 80, {
      categories: [
        {
          id: "access_discovery",
          slug: "access-discovery",
          label: "Access and discovery",
          weight: 35,
          a: 90,
          b: 70,
          checkpoints: [
            {
              id: "1.1",
              name: "robots.txt",
              chip: null,
              a: { status: "pass", score: 10, maxScore: 10, details: "Present", caveat: null },
              b: { status: "fail", score: 0, maxScore: 10, details: "Missing", caveat: null },
            },
          ],
        },
        {
          id: "readable_content",
          slug: "readable-content",
          label: "Readable content",
          weight: 35,
          a: 50,
          b: 90,
          checkpoints: [],
        },
      ],
    });
    const { html } = await render(pair, "en");
    // Back link to start a new comparison.
    expect(html).toContain('href="/en/compare"');
    // Directional lead indicators point toward the leading column without error red.
    const results = html.split('id="compare-results"')[1] ?? "";
    expect(results).toContain("ph-arrow-left-bold");
    expect(results).toContain("ph-arrow-right-bold");
    expect(results).not.toContain("ph-arrow-down-bold");
    expect(results).toContain("text-info-strong");
    // Checkpoint notes drop left indent on narrow mobile widths.
    expect(results).toContain("sm:pl-8");
    expect(results).toContain("text-success-strong");
    expect(results).toContain("text-error-strong");
    // No sub-12px text and profile domain labels stay accessible on desktop.
    expect(html).not.toContain("text-[11px]");
  });
});
