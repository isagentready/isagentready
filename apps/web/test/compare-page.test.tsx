import { paraglideMiddleware } from "@isagentready/i18n/server";
import type {
  CategoryPair,
  CheckpointPair,
  CheckpointSide,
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

  describe("the verdict and the category rows", () => {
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

    it("shows the two scores side by side and gives the higher one the primary color", async () => {
      const scoreClass = (html: string, key: "a" | "b"): string =>
        new RegExp(`id="compare-score-${key}".*?<dd class="([^"]*)"`, "su").exec(html)?.[1] ?? "";
      const { html } = await render(board(), "en");
      expect(html).toMatch(/id="compare-scores"[^>]*grid-cols-\[minmax\(0,1fr\)_auto_minmax/);
      expect(scoreClass(html, "a")).toContain("text-primary");
      expect(scoreClass(html, "b")).not.toContain("text-primary");
      const swapped = (await render(scored(50, 72), "en")).html;
      expect(scoreClass(swapped, "a")).not.toContain("text-primary");
      expect(scoreClass(swapped, "b")).toContain("text-primary");
    });

    it("shows each category as two bars on one scale with the difference as a number", async () => {
      const { html } = await render(board(), "en");
      const results = html.split('id="compare-results"')[1] ?? "";
      expect(results).toMatch(/style="width:90%"/);
      expect(results).toMatch(/style="width:70%"/);
      expect(results).toMatch(/>\+20</);
      expect(results).toContain("first.example leads by 20 pts");
    });

    it("gives the first site the bar colors of the categories in the legend", async () => {
      const { html } = await render(board(), "en");
      const results = html.split('id="compare-results"')[1] ?? "";
      const [legend = "", cards = ""] = results.split("<details", 2);
      const swatch = legend.split("<li")[1]?.split("first.example")[0] ?? "";
      const colors = swatch.match(/\bbg-[a-z-]+/gu) ?? [];
      expect(colors.length).toBeGreaterThan(0);
      expect(cards).toContain(`${colors[0] ?? ""}" style="width:90%"`);
    });

    it("shows no legend color of a category without a bar", async () => {
      const { categories } = board();
      const [first] = categories;
      expect(first).toBeDefined();
      const view = { ...board(), categories: categories.map((pair) => ({ ...pair, a: null })) };
      const { html } = await render(view, "en");
      const legend = html.split('id="compare-results"')[1]?.split("<details")[0] ?? "";
      expect(legend.split("<li")[1]?.split("first.example")[0]).not.toMatch(/\bbg-/u);
    });

    it("writes each domain in lower case in the HTML", async () => {
      const { html } = await render(board(), "en");
      expect(html).toMatch(/<h1[^>]*>first\.example vs second\.example<\/h1>/);
      expect(html).not.toContain("FIRST.EXAMPLE");
    });

    it("wraps a long winning domain in the verdict instead of cutting it off", async () => {
      const { html } = await render(board(), "en");
      const heading = /id="compare-verdict"[^>]*><h2 class="([^"]*)">first\.example leads by/.exec(
        html,
      );
      expect(heading?.[1]).toContain("[overflow-wrap:anywhere]");
      expect(heading?.[1]).not.toContain("truncate");
    });

    it("names the site of each bar for a screen reader", async () => {
      const { html } = await render(board(), "en");
      const card = html.split('id="compare-results"')[1]?.split("</summary>")[0] ?? "";
      expect(card).toContain('<span class="sr-only">first.example</span>');
      expect(card).toContain('<span class="sr-only">second.example</span>');
    });

    it("marks a tied category", async () => {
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
      expect(results).toContain(">Tie</span>");
      expect(results).not.toContain("leads by");
    });
  });

  it("states the leader and the difference for either leader", async () => {
    const verdict = async (a: number, b: number, locale: "en" | "nl"): Promise<string> =>
      (await render(scored(a, b), locale)).html
        .split('id="compare-verdict"')[1]
        ?.split("</p>")[0]
        ?.replace(/<[^>]*>/gu, "") ?? "";
    const ahead = await verdict(70, 50, "en");
    expect(ahead).toContain("first.example leads by 20 pts");
    expect(ahead).toContain(
      "first.example scored 70/100 and second.example scored 50/100 under methodology 2027-01, a difference of 20 points.",
    );
    const behind = await verdict(40, 75, "en");
    expect(behind).toContain("second.example leads by 35 pts");
    expect(behind).toContain("second.example scored 75/100 and first.example scored 40/100");
    expect(await verdict(70, 69, "en")).toContain("first.example leads by 1 pt");
    expect(await verdict(70, 50, "nl")).toContain("first.example leidt met 20 punten");
    const tie = await verdict(60, 60, "en");
    expect(tie).toContain("a tie!");
    expect(tie).toContain("Both websites scored 60/100 under methodology 2027-01.");
  });

  it("gives each category of methodology 2027-01 its own color", async () => {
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
    const results = html.split('id="compare-results"')[1] ?? "";
    const colors = [...results.matchAll(/<summary[\s\S]*?<span class="[^"]*(bg-cat-[a-z]+)/g)].map(
      (match) => match[1],
    );
    expect(colors).toEqual([
      "bg-cat-discovery",
      "bg-cat-semantics",
      "bg-cat-interaction",
      "bg-cat-protocols",
    ]);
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

    const sectionOf = (html: string): string =>
      html.split('id="compare-composition"')[1]?.split("</section>")[0] ?? "";

    it("shows the points of each category before the category rows", async () => {
      const { html } = await render(pair(), "en");
      expect(html.indexOf('id="compare-composition"')).toBeLessThan(
        html.indexOf('id="compare-results"'),
      );
      const section = sectionOf(html);
      // 41.2% at 80, 41.2% at 100 and 17.6% at 100 or 0.
      expect(section).toContain("Access and discovery: 33, Readable content: 41, Interaction: 18");
      expect(section).toContain("Access and discovery: 33, Readable content: 41</p>");
      expect(section).toContain("Difference 90 − 75 = 15");
    });

    it("explains the weight of a category without a score by its state", async () => {
      const current = pair();
      const section = sectionOf((await render(current, "en")).html);
      expect(section).toContain("Agent interfaces excluded for first.example.");
      expect(section).toContain(
        "No public agent interface was found, so its 15% weight moves to the other 3 categories: 35/85, 35/85, and 15/85.",
      );
      const unavailable = composition(100).map((entry) =>
        entry.id === "agent_interfaces"
          ? { ...entry, state: "unavailable" as const, unavailable_reason: "not_measured" as const }
          : entry,
      );
      const timeout = sectionOf(
        (
          await render(
            {
              ...current,
              a: { ...current.a, composition: unavailable },
              b: { ...current.b, composition: unavailable },
            },
            "en",
          )
        ).html,
      );
      expect(timeout).toContain("The category was not measured, so its 15% weight moves");
      expect(timeout).not.toContain("No public agent interface was found");
    });

    it("links each category to that category in the report of the compared scan", async () => {
      const section = sectionOf((await render(pair(), "nl")).html);
      expect(section).toContain(
        'href="/nl/scan/first.example/snapshots/0f8fad5b-d9cb-469f-a165-70867728950e#cat-access_discovery"',
      );
      expect(section).not.toContain('href="/nl/scan/first.example#');
      // A view without the id of the compared scan links to the latest report.
      expect(section).toContain('href="/nl/scan/second.example#cat-interaction"');
      expect(section).not.toContain('href="#cat-');
      expect(section).toContain('aria-label="first.example: Access and discovery"');
    });

    it("names each link in place of its path", async () => {
      const section = sectionOf((await render(pair(), "nl")).html);
      const links = [...section.matchAll(/<a [^>]*>([^<]*)<\/a>/gu)].map(([, text]) => text ?? "");
      expect(links.filter((text) => text === "Bekijk het volledige rapport")).toHaveLength(2);
      expect(links).toContain("Access and discovery");
      expect(links.filter((text) => /[#/_]/u.test(text.replaceAll(/\(.*\)/gu, "")))).toEqual([]);
      expect(section).toContain('aria-label="first.example: Bekijk het volledige rapport"');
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
    expect(failedHtml).toMatch(
      /<form[^>]*method="post"[\s\S]*<button type="submit"[^>]*>Try again</,
    );

    const running: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "running" },
      b: { domain: "second.example", status: "completed" },
    };
    const { html: runningHtml } = await renderView(running, "en");
    expect(runningHtml).toContain("Scanning");
  });

  const checkpoint = (
    id: string,
    a: Partial<CheckpointSide> | null,
    b: Partial<CheckpointSide> | null,
  ): CheckpointPair => {
    const full = (fields: Partial<CheckpointSide> | null): CheckpointSide | null =>
      fields === null
        ? null
        : { status: "pass", score: null, maxScore: null, details: null, caveat: null, ...fields };
    return { id, name: `Checkpoint ${id}`, chip: null, a: full(a), b: full(b) };
  };

  const access = (checkpoints: ReadonlyArray<CheckpointPair>): CategoryPair => ({
    id: "access_discovery",
    slug: "access-discovery",
    label: "Access and discovery",
    weight: 35,
    a: 90,
    b: 70,
    checkpoints,
  });

  const rowsOf = (html: string): ReadonlyArray<string> =>
    (html.split('id="compare-results"')[1] ?? "").split("<li").slice(1);

  it("gives the edge to a pass over a fail without points and to no side when one is not measured", async () => {
    const { html } = await render(
      scored(90, 70, {
        categories: [
          access([
            checkpoint("pass-fail", {}, { status: "fail" }),
            checkpoint("partial-pass", { status: "partial", score: 5, maxScore: 10 }, {}),
            checkpoint("tie", {}, {}),
            checkpoint("unmeasured", {}, { status: "not_measured" }),
            checkpoint("missing", {}, null),
          ]),
        ],
      }),
      "en",
    );
    const edges = rowsOf(html)
      .filter((row) => row.includes("Edge: "))
      .map((row) => /Edge: <\/span>([^<]*)</.exec(row)?.[1]);
    expect(edges).toEqual(["A", "B", "Tie", "-", "-"]);
    expect(html).toContain(
      "5 checkpoints. A is ahead in 1, B is ahead in 1. 2 are not measured on B.",
    );
  });

  it("localizes the checkpoint status and shows what the scanner found on a side that did not pass", async () => {
    const pair = scored(90, 70, {
      categories: [
        access([
          checkpoint(
            "1.1",
            { score: 10, maxScore: 10, details: "Present" },
            { status: "fail", score: 0, maxScore: 10, details: "Missing", caveat: "Bot check" },
          ),
          checkpoint("1.2", {}, { status: "skip" }),
        ]),
      ],
    });
    const nl = (await render(pair, "nl")).html;
    expect(nl).toContain(">Geslaagd 10/10<");
    expect(nl).toContain(">Gefaald 0/10<");
    expect(nl).toContain(">Overgeslagen<");
    expect(nl).not.toMatch(/>pass/iu);
    const { html } = await render(pair, "en");
    expect(html).toContain("second.example: Missing Bot check");
    expect(html).not.toContain("Present");
    expect(html.split('id="compare-results"')[1]).toMatch(/<summary[^>]*focus-visible:outline-2/);
    expect(html).not.toContain("text-base-content/40");
  });

  it("gives the difference from the side of site A and marks a profile without two scores", async () => {
    const { html } = await render(
      scored(70, 80, {
        categories: [access([]), { ...access([]), id: "readable_content", a: 50, b: 90 }],
        profiles: [
          { label: "Search", a: { kind: "score", score: 90 }, b: { kind: "score", score: 80 } },
          { label: "Tools", a: { kind: "score", score: 90 }, b: { kind: "not_applicable" } },
        ],
      }),
      "en",
    );
    const results = html.split('id="compare-results"')[1] ?? "";
    expect(results).toContain('<span aria-hidden="true">+20</span>');
    expect(results).toContain('<span aria-hidden="true">−40</span>');
    expect(results).toContain("second.example leads by 40 pts");
    const profiles = html.split('id="compare-profiles"')[1]?.split("</section>")[0] ?? "";
    expect(profiles).toContain('<span aria-hidden="true">+10 pts</span>');
    expect(profiles).toContain(">N/A<");
    expect(profiles).toContain(">Not comparable<");
    expect(profiles).toContain('<span class="sr-only">second.example</span>');
  });

  it("labels the form, shows the error of each field and keeps the sites in the swap link", async () => {
    const empty: CompareSelect = {
      state: "select",
      domainA: "",
      domainB: "",
      errorA: null,
      errorB: null,
    };
    const { html } = await renderView(empty, "en");
    expect(html).toMatch(/<label[^>]*><span class="(?![^"]*sr-only)[^"]*">Website A<\/span><input/);
    expect(html).not.toContain("Swap domains");
    const invalid = (
      await renderView({ ...empty, domainA: "bad", errorA: "Please enter a valid domain" }, "en")
    ).html;
    expect(invalid).toMatch(/aria-invalid="true" aria-describedby="compare-domain-a-error"/);
    expect(invalid).toMatch(/id="compare-domain-a-error" role="alert"[^>]*>Please enter a valid/);
    expect(invalid).toContain('href="/en/compare?domain_b=bad"');
  });

  it("shows the status of each side with a way back", async () => {
    const running: ComparePending = {
      state: "pending",
      a: { domain: "first.example", status: "running" },
      b: { domain: "second.example", status: "failed" },
    };
    const { html } = await renderView(running, "en");
    expect(html).toMatch(/<a href="\/en\/compare"[^>]*>.*?Compare<\/a>/);
    expect(html.match(/Scanning\.\.\./g)).toHaveLength(1);
    expect(html).toContain("Scan failed");
    expect(html).toContain('http-equiv="refresh" content="5"');
    expect(html).toMatch(/<h1[^>]*\[overflow-wrap:anywhere\]/);
  });
});
