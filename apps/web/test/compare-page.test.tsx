import { paraglideMiddleware } from "@isagentready/i18n/server";
import type {
  ComparePending,
  CompareResult,
  CompareSelect,
  CompareView,
  CompositionCategory,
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

  describe("the scoreboard", () => {
    const bands2027 = [
      { id: "a", label: "A", min: 90, max: 100, tone: "green" as const },
      { id: "b", label: "B", min: 75, max: 89, tone: "green" as const },
      { id: "c", label: "C", min: 60, max: 74, tone: "orange" as const },
      { id: "d", label: "D", min: 40, max: 59, tone: "red" as const },
      { id: "f", label: "F", min: 0, max: 39, tone: "red" as const },
    ];
    const segments = [
      { label: "Access and discovery", target: "access_discovery", value: 80, weight: 35 },
      { label: "Readable content", target: "readable_content", value: 60, weight: 35 },
    ].map((segment) => ({ ...segment, max: 100, color: "discovery" }));
    const board = (): CompareResult =>
      scored(72, 50, {
        a: side("first.example", { score: 72, grade: "C", outcome: "scored", segments }),
        b: side("second.example", { score: 50, grade: "D", outcome: "scored", segments }),
        bands: bands2027,
        categories: [
          {
            id: "access_discovery",
            slug: "access-discovery",
            label: "Access and discovery",
            weight: 35,
            a: 90,
            b: 70,
            checkpoints: [],
          },
        ],
      });

    it("puts the verdict before the two scores", async () => {
      const { html } = await render(board(), "en");
      const verdict = html.indexOf('id="compare-verdict"');
      expect(verdict).toBeGreaterThan(-1);
      expect(verdict).toBeLessThan(html.indexOf('id="compare-score-a"'));
      expect(verdict).toBeLessThan(html.indexOf('id="compare-score-b"'));
    });

    it("shows the two scores side by side at each width, with the grade and a bar in the band color", async () => {
      const { html } = await render(board(), "en");
      const scores = html.split('id="compare-scores"')[1]?.split('id="compare-score-a"')[0] ?? "";
      expect(scores).toContain("grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
      expect(scores).not.toContain("grid-cols-1");
      const a = html.split('id="compare-score-a"')[1]?.split('id="compare-score-b"')[0] ?? "";
      // 72 is orange under the bands of 2027-01 (green from 75), not green as with 70/40.
      expect(a).toMatch(/<p[^>]*text-warning[^>]*>72<\/p>/);
      expect(a).toMatch(/<p[^>]*text-warning[^>]*>C<\/p>/);
      expect(a).toMatch(/class="[^"]*bg-warning[^"]*" style="width:72%"/);
      const b = html.split('id="compare-score-b"')[1] ?? "";
      expect(b).toMatch(/<p[^>]*text-error[^>]*>50<\/p>/);
    });

    it("draws the arc of each gauge in the band color, not in the category colors", async () => {
      const { html } = await render(board(), "en");
      const config = /id="gauge-a"[^>]*data-config="([^"]*)"/.exec(html)?.[1] ?? "";
      const decoded = config.replaceAll("&quot;", '"');
      expect(decoded).toContain('"band":"orange"');
      expect(decoded).toContain('"color":"band"');
      expect(decoded).not.toContain('"color":"discovery"');
    });

    it("shows each category as two bars on one scale with the difference as a number", async () => {
      const { html } = await render(board(), "en");
      const results = html.split('id="compare-results"')[1] ?? "";
      expect(results).toMatch(/style="width:90%"/);
      expect(results).toMatch(/style="width:70%"/);
      expect(results).toMatch(/>\+20</);
      expect(results).toContain("first.example leads by 20 pts");
    });

    it("writes the title with a visible space around vs and shows each domain in lower case", async () => {
      const { html } = await render(board(), "en");
      expect(html).toMatch(
        /<h1[^>]*\[word-spacing:0\.25em\][^>]*>first\.example vs second\.example/,
      );
      expect(html).not.toMatch(
        /class="[^"]*uppercase[^"]*"[^>]*>(first\.example|second\.example)</,
      );
    });

    it("wraps a long winning domain in the verdict instead of cutting it off", async () => {
      const { html } = await render(board(), "en");
      const verdict = html.split('id="compare-verdict"')[1]?.split("</p>")[0] ?? "";
      expect(verdict).toMatch(
        /<p class="[^"]*\[overflow-wrap:anywhere\][^"]*">first\.example leads/,
      );
      expect(verdict).not.toMatch(/<p class="[^"]*truncate/);
    });

    it("names each site visibly in a category row and hides the decorative favicons", async () => {
      const { html } = await render(board(), "en");
      const card = html.split('id="compare-results"')[1]?.split("<details")[0] ?? "";
      expect(card).toMatch(
        /<span class="(?![^"]*sr-only)[^"]*" title="first\.example">first\.example<\/span>/,
      );
      expect(card).toMatch(
        /<span class="(?![^"]*sr-only)[^"]*" title="second\.example">second\.example<\/span>/,
      );
      expect(card).not.toContain('class="sr-only">first.example');
      const badges = [...html.matchAll(/<div aria-[^>]*data-initial="[A-Z]"/g)].length;
      const hidden = [...html.matchAll(/<div aria-hidden="true"[^>]*data-initial="[A-Z]"/g)].length;
      expect(badges).toBeGreaterThan(0);
      expect(hidden).toBe(badges);
      expect(html).not.toMatch(/<div (?![^>]*aria-hidden)[^>]*data-initial="[A-Z]"/);
    });

    it("shows a tied category as a difference of zero", async () => {
      const { html } = await render(
        scored(60, 60, {
          categories: [
            {
              id: "interaction",
              slug: "interaction",
              label: "Interaction",
              weight: 15,
              a: 70,
              b: 70,
              checkpoints: [],
            },
          ],
        }),
        "en",
      );
      const results = html.split('id="compare-results"')[1] ?? "";
      expect((results.match(/>±0</g) ?? []).length).toBe(2);
    });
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

  describe("the score composition", () => {
    const category = (
      id: CompositionCategory["id"],
      step: CompositionCategory["step"],
      label: string,
      fields: Partial<CompositionCategory>,
    ): CompositionCategory => ({
      id,
      step,
      label,
      weight: 35,
      state: "scored",
      unavailable_reason: null,
      percentage: 100,
      grade: "A",
      share: 35,
      points_lost: 0,
      ...fields,
    });
    const composition = (interaction: number): ReadonlyArray<CompositionCategory> => [
      category("access_discovery", "find", "Access and discovery", {
        share: 41.2,
        percentage: 80,
        grade: "B",
        points_lost: 8.2,
      }),
      category("readable_content", "read", "Readable content", { share: 41.2, points_lost: 0 }),
      category("interaction", "act", "Interaction", {
        weight: 15,
        share: 17.6,
        percentage: interaction,
        grade: interaction < 40 ? "F" : "A",
        points_lost: Math.round(((17.6 * (100 - interaction)) / 100) * 10) / 10,
      }),
      category("agent_interfaces", "act", "Agent interfaces", {
        weight: 15,
        state: "not_applicable",
        percentage: null,
        grade: null,
        share: null,
        points_lost: null,
      }),
    ];
    const pair = (): CompareResult =>
      scored(90, 75, {
        a: side("first.example", {
          score: 90,
          grade: "A",
          outcome: "scored",
          composition: composition(100),
          scanId: "0f8fad5b-d9cb-469f-a165-70867728950e",
        }),
        b: side("second.example", {
          score: 75,
          grade: "B",
          outcome: "scored",
          composition: composition(0),
        }),
      });

    it("shows how the score of each site is built, before the category cards", async () => {
      const { html } = await render(pair(), "en");
      const section =
        html.split('id="compare-composition"')[1]?.split('id="compare-results"')[0] ?? "";
      expect(html.indexOf('id="compare-composition"')).toBeLessThan(
        html.indexOf('id="compare-results"'),
      );
      const cards = section.split("data-compare-composition").slice(1);
      expect(cards).toHaveLength(2);
      expect(cards[0]).toContain("first.example");
      expect(cards[1]).toContain("second.example");
      expect(section).toContain("How the score is built");
      // The rows of each card: Find, Read and Act with the categories of each step.
      for (const card of cards) {
        expect(card.match(/data-composition-category="/g)).toHaveLength(4);
        expect(card).toContain("Scored category weights (85) rescale");
      }
      expect(cards[1]).toContain("-17.6 pts");
      expect(cards[0]).toContain("-8.2 pts");
    });

    it("gives each category row the icon of that category on the cards and in the rankings", async () => {
      const { html } = await render(pair(), "en");
      const card =
        html.split('id="compare-composition"')[1]?.split("data-compare-composition")[1] ?? "";
      const icons = [
        ...card.matchAll(/data-composition-category="([a-z_]+)"[\s\S]*?class="(ph-[a-z-]+)/g),
      ].map((match) => [match[1], match[2]]);
      expect(icons).toEqual([
        ["access_discovery", "ph-magnifying-glass-duotone"],
        ["readable_content", "ph-tree-structure-duotone"],
        ["interaction", "ph-cursor-click-duotone"],
        ["agent_interfaces", "ph-plugs-connected-duotone"],
      ]);
    });

    it("links each category row to that category in the report of the compared scan", async () => {
      const { html } = await render(pair(), "nl");
      const section =
        html.split('id="compare-composition"')[1]?.split('id="compare-results"')[0] ?? "";
      expect(section).toContain(
        'href="/nl/scan/first.example/snapshots/0f8fad5b-d9cb-469f-a165-70867728950e#cat-access_discovery"',
      );
      expect(section).not.toContain('href="/nl/scan/first.example#');
      // A view without the id of the compared scan links to the latest report.
      expect(section).toContain('href="/nl/scan/second.example#cat-interaction"');
      expect(section).not.toContain('href="#cat-');
    });

    it("names the site in the caption of each table", async () => {
      const { html } = await render(pair(), "en");
      const section =
        html.split('id="compare-composition"')[1]?.split('id="compare-results"')[0] ?? "";
      const captions = [...section.matchAll(/<caption[^>]*>([^<]*)<\/caption>/g)].map(
        (match) => match[1],
      );
      expect(captions).toEqual([
        "first.example: Category scores and the points that each category loses",
        "second.example: Category scores and the points that each category loses",
      ]);
    });

    it("shows no score composition for a comparison without it", async () => {
      const { html } = await render(scored(70, 50, {}), "en");
      expect(html).not.toContain('id="compare-composition"');
    });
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
    // Each scoreboard column constrains its width, so a long domain truncates on mobile.
    expect(html).toContain("max-w-full min-w-0 items-center gap-2");
    expect(html).toMatch(/<h2 class="min-w-0 truncate[^"]*" title="very-long-subdomain/);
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
    // The lead in points stands next to the bar of the leading site, without error red.
    const results = html.split('id="compare-results"')[1] ?? "";
    const rows = results.split("<h3").slice(1);
    expect(rows[0]).toMatch(/>\+20<\/span>[\s\S]*>70<\/span><span[^>]*><\/span>/);
    expect(rows[1]).toMatch(/>50<\/span><span[^>]*><\/span>[\s\S]*>\+40<\/span>/);
    const fills = [...results.matchAll(/rounded-full (bg-[^"]+)" style="width/g)].map((f) => f[1]);
    expect(new Set(fills)).toEqual(new Set(["bg-primary", "bg-base-content/35"]));
    // Checkpoint notes drop left indent on narrow mobile widths.
    expect(results).toContain("sm:pl-8");
    expect(results).toContain("text-success-strong");
    expect(results).toContain("text-error-strong");
    // No sub-12px text and profile domain labels stay accessible on desktop.
    expect(html).not.toContain("text-[11px]");
  });
});
