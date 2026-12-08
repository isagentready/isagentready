/**
 * The notice of the rankings rebuild, from the stage setting to the page. The setting is off by
 * default. The production stage turns it on until the cohort rescan of the cutover ends
 * (docs/operations/cutover.md, step 20).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { type Locale, overwriteGetLocale } from "@isagentready/i18n";
import type { RankingsView, UnrankedView } from "@isagentready/rankings-page/model";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { RankingsRouteView } from "../src/pages/rankings-page.tsx";
import { shellConfig } from "../src/shell/config.ts";
import { defaultShellConfig, type ShellConfig } from "../src/shell/context.ts";
import { rankingsNoticeBindings } from "../src/shell/rankings-notice-binding.ts";

const ROOT = path.join(import.meta.dirname, "../../..");

const bind = (stage: Readonly<Record<string, string>>) =>
  Config.all(rankingsNoticeBindings).parse(ConfigProvider.fromUnknown(stage));

const view: RankingsView = {
  industry: null,
  params: { page: 1, sort: "score_desc", category: null, grade: null, search: "" },
  defaultCategory: null,
  categories: [{ slug: "access-discovery", label: "Access and discovery" }],
  grades: [{ id: "high", label: "A-B", min: 70, max: 100, tone: "green" }],
  industries: [],
  stats: { total: 0, average: 0, green: 0, greenMinimum: 70 },
  total: 0,
  pages: 0,
  rows: [],
  topList: { total: 0, domains: [] },
};

const unranked: UnrankedView = {
  group: "not-measurable",
  page: 1,
  hasNext: false,
  sites: [],
};

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);

const render = (
  locale: Locale,
  shell: ShellConfig,
  loaded: { readonly kind: string; readonly view: unknown },
): string => {
  activeLocale = locale;
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [`/${locale}/rankings`] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <RankingsRouteView context={{ locale, shell }} loaded={loaded} />
    </RouterContextProvider>,
  );
};

const on: ShellConfig = { ...shellConfig({}, "isagentready"), rankingsRebuildNotice: true };

describe("the stage setting of the rankings notice", () => {
  it("is off when the stage does not set it", () => {
    const env = Effect.runSync(bind({}));
    expect(env).toEqual({ RANKINGS_REBUILD_NOTICE: "false" });
    expect(shellConfig(env, "isagentready").rankingsRebuildNotice).toBe(false);
  });

  it("is on when the stage sets true", () => {
    const env = Effect.runSync(bind({ RANKINGS_REBUILD_NOTICE: "true" }));
    expect(env).toEqual({ RANKINGS_REBUILD_NOTICE: "true" });
    expect(shellConfig(env, "isagentready").rankingsRebuildNotice).toBe(true);
    expect(shellConfig(env, "webmcpaudit").rankingsRebuildNotice).toBe(true);
  });

  it("stops the deploy on a value that is not a boolean", () => {
    expect(Exit.isFailure(Effect.runSyncExit(bind({ RANKINGS_REBUILD_NOTICE: "maybe" })))).toBe(
      true,
    );
  });

  const isPublicExport = existsSync(path.join(ROOT, ".public-export"));

  it.skipIf(isPublicExport)(
    "is a boolean on the production stage and unset on the preview stages",
    () => {
      // The operator removes the production line after the rescan, without a change of this test.
      const setting = (file: string): string | null =>
        /^RANKINGS_REBUILD_NOTICE=(.*)$/m.exec(readFileSync(path.join(ROOT, file), "utf8"))?.[1] ??
        null;
      expect([null, "true", "false"]).toContain(setting(".env.production"));
      expect(setting(".env.preview")).toBeNull();
    },
  );
});

describe("the rankings notice on the page", () => {
  it("is absent when the setting is off", () => {
    const html = render("en", defaultShellConfig, { kind: "view", view });
    expect(html).not.toContain('id="rankings-rebuild-notice"');
  });

  it("explains the rebuild in English in one line above the results", () => {
    const html = render("en", on, { kind: "view", view });
    const notice = html.split('id="rankings-rebuild-notice"')[1]?.split("</p>")[0] ?? "";
    expect(notice).toContain("We are rebuilding the rankings.");
    expect(notice).toContain(
      "Each new scan uses methodology 2027-01. A website returns to the rankings when its new scan is complete.",
    );
    // Below 1280 px only the first sentence shows, so the notice stays one line. The full Dutch
    // text needs about 1000 px and wraps at 640, 768 and 1024 px (#287).
    expect(notice).toMatch(/<span class="hidden xl:inline"> ?Each new scan/);
    // One paragraph, not a card with a heading.
    expect(notice).not.toContain("<h2");
    expect(html.indexOf("ranking-lists")).toBeLessThan(html.indexOf("rankings-rebuild-notice"));
    expect(html.indexOf("rankings-filter-form")).toBeLessThan(
      html.indexOf("rankings-rebuild-notice"),
    );
    expect(html.indexOf("rankings-rebuild-notice")).toBeLessThan(
      html.indexOf('id="rankings-results"'),
    );
  });

  it("explains the rebuild in Dutch", () => {
    const html = render("nl", on, { kind: "view", view });
    expect(html).toContain("We bouwen de ranglijst opnieuw op");
    expect(html).toContain("Elke nieuwe scan gebruikt methodologie 2027-01.");
    expect(html).toContain("Een website komt terug in de ranglijst zodra de nieuwe scan klaar is.");
  });

  it("also shows on the list of websites without a ranking", () => {
    const html = render("en", on, { kind: "unranked", view: unranked });
    expect(html).toContain('id="rankings-rebuild-notice"');
    // On a list of websites without a rank, "this list" would be wrong: the text names the rankings.
    expect(html).not.toContain("appears in this list");
  });
});
