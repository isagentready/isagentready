import { paraglideMiddleware } from "@isagentready/i18n/server";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import {
  CheckpointHeader,
  DetailsSection,
  FixSection,
  RetiredNote,
} from "../src/pages/checkpoint-page.tsx";
import { methodologyVersionHead } from "../src/pages/methodology-page.tsx";
import { Route as CheckpointRoute } from "../src/routes/$locale/methodology/checkpoints/$id.tsx";
import { Route as MethodologyVersionRoute } from "../src/routes/$locale/methodology/$version.tsx";
import { Route as MethodologyRoute } from "../src/routes/$locale/methodology/index.tsx";
import {
  checkpointPage,
  currentCheckpointIds,
  methodologyPage,
} from "../src/server/methodology.ts";
import { defaultShellConfig } from "../src/shell/context.ts";

const renderRoute = async (
  locale: "en" | "nl",
  path: string,
  component: typeof MethodologyRoute.options.component,
  loaderData: unknown,
): Promise<string> => {
  const rootRoute = createRootRoute({ component: Outlet });
  const pageRoute = createRoute({
    getParentRoute: () => rootRoute,
    path,
    beforeLoad: () => ({ locale, shell: defaultShellConfig }),
    loader: () => loaderData,
    ...(component === undefined ? {} : { component }),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([pageRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await router.load();
  const response = await paraglideMiddleware(
    new Request(`https://isagentready.com${path}`),
    () => new Response(renderToStaticMarkup(<RouterProvider router={router} />)),
  );
  return response.text();
};

/** The text of each grade tile, for example `A 90 to 100`. */
const gradeTiles = (html: string): ReadonlyArray<string> =>
  [...html.matchAll(/<li data-grade-band="[^"]*"[^>]*>([\s\S]*?)<\/li>/g)].map((tile) =>
    (tile[1] ?? "")
      .replaceAll(/<[^>]*>/g, " ")
      .replaceAll(/\s+/g, " ")
      .trim(),
  );

describe("methodology and checkpoint pages", () => {
  it("renders the footer and puts a space after the colon in profile checkpoint mappings", async () => {
    const data = methodologyPage("en");
    expect(data).not.toBeNull();
    const html = await renderRoute(
      "en",
      "/en/methodology",
      MethodologyRoute.options.component,
      data,
    );
    expect(html).toContain("<footer");
    expect(html).toContain('<span class="font-semibold">Scored: </span>');
    expect(html).not.toContain('<span class="font-semibold">Scored:</span>');
  });

  it("renders the footer on checkpoint pages, shows both ids with the category, and renders retired notes", async () => {
    const lookup = checkpointPage("en", "ia.robots-txt");
    expect(lookup.kind).toBe("found");
    if (lookup.kind !== "found") {
      return;
    }
    const html = await renderRoute(
      "en",
      "/en/methodology/checkpoints/ia.robots-txt",
      CheckpointRoute.options.component,
      { ...lookup, aggregate: null },
    );
    expect(html).toContain("<footer");

    const headerHtml = renderToStaticMarkup(
      <CheckpointHeader locale="en" definition={lookup.data.definition} />,
    );
    expect(headerHtml).toContain(">ia.robots-txt (1.1)</span>");
    expect(headerHtml).toContain("Access and discovery");

    const retiredHtml = renderToStaticMarkup(<RetiredNote retired="2026-09-01" />);
    expect(retiredHtml).toContain("data-retired-note");
    expect(retiredHtml).toContain("2026-09-01");
    expect(retiredHtml).not.toContain("href=");

    const fixHtml = renderToStaticMarkup(
      <FixSection locale="en" definition={lookup.data.definition} />,
    );
    expect(fixHtml).toContain("data-fix-steps");
    expect(fixHtml).not.toContain("list-decimal");

    const detailsHtml = renderToStaticMarkup(
      <DetailsSection definition={lookup.data.definition} />,
    );
    expect(detailsHtml).toContain("data-checkpoint-details");
    expect(detailsHtml).toContain('href="/api/v2/checkpoints/ia.robots-txt"');
  });

  it("shows checkpoints and weights by default, adds section jump links and avoids nested disclosures", async () => {
    const data = methodologyPage("en");
    expect(data).not.toBeNull();
    const html = await renderRoute(
      "en",
      "/en/methodology",
      MethodologyRoute.options.component,
      data,
    );
    // Section jump links match DOM order: spec, scoring, changelog.
    const specIdx = html.indexOf('href="#methodology-spec"');
    const scoringIdx = html.indexOf('href="#scoring"');
    const changelogIdx = html.indexOf('href="#changelog"');
    expect(specIdx).toBeGreaterThan(-1);
    expect(scoringIdx).toBeGreaterThan(specIdx);
    expect(changelogIdx).toBeGreaterThan(scoringIdx);
    // Primary disclosures open by default.
    expect(html).toMatch(
      /<details[^>]*open=""[^>]*id="methodology-checkpoints"|<details[^>]*id="methodology-checkpoints"[^>]*open=""/,
    );
    // The weights are a card that is always visible, not a disclosure.
    expect(html).toContain('<div id="methodology-weights"');
    // Grade B uses the green band and grade D uses the red band.
    expect(html).toMatch(/data-grade-band="B" class="[^"]*bg-score-high-tint/);
    expect(html).toMatch(/data-grade-band="D" class="[^"]*bg-score-low-tint/);
    // Changelog entries render as structured articles rather than nested details disclosures.
    const changelog = html.split('id="changelog-versions"')[1]?.split("</section>")[0] ?? "";
    expect(changelog).toContain("<article");
    expect((changelog.match(/<details\b/g) ?? []).length).toBe(0);
    // Mobile checkpoint rows stack vertically instead of pushing wrapped badges right with ml-auto.
    const checkpoints = html.split('id="methodology-checkpoints"')[1]?.split("</details>")[0] ?? "";
    expect(checkpoints).toContain("flex-col gap-2 py-3 sm:flex-row");
  });

  it("presents methodology 2027-01 as current with four categories, access gate, five grade bands and history links", async () => {
    const data = methodologyPage("en");
    expect(data).not.toBeNull();
    expect(data?.version).toBe("2027-01");
    expect(data?.scoring.version).toBe("2027-01");
    expect(data?.scoring.weights.map((entry) => entry.category)).toEqual([
      "access_discovery",
      "readable_content",
      "interaction",
      "agent_interfaces",
    ]);
    expect(data?.scoring.gradeBands.map((band) => `${band.grade} ${band.minScore}+`)).toEqual([
      "A 90+",
      "B 75+",
      "C 60+",
      "D 40+",
      "F 0+",
    ]);
    expect(data?.changelog[0]?.version).toBe("2027-01");
    expect(data?.profileMapping.map((entry) => entry.profile)).toEqual([
      "ai_search_visibility",
      "browser_agent_usability",
      "api_tool_readiness",
    ]);

    const enHtml = await renderRoute(
      "en",
      "/en/methodology",
      MethodologyRoute.options.component,
      data,
    );
    expect(enHtml).toContain('data-methodology-version="">Current version 2027-01<');
    expect(enHtml).toContain("Access and discovery");
    expect(enHtml).toContain("Readable content");
    expect(enHtml).toContain("Interaction");
    expect(enHtml).toContain("Agent interfaces");
    expect(enHtml).toContain('data-access-gate=""');
    expect(enHtml).toContain(
      "When the access gate fails, the scanner cannot read the site and the scan gets no score, no grade and no rank.",
    );
    expect(enHtml).toContain("/en/methodology/checkpoints/ia.bot-accessibility");
    expect(gradeTiles(enHtml)).toEqual([
      "A 90 to 100",
      "B 75 to 89",
      "C 60 to 74",
      "D 40 to 59",
      "F 0 to 39",
    ]);
    expect(enHtml).toContain('href="/api/v2/methodology/2027-01/scoring"');
    expect(enHtml).toContain('href="/en/methodology/2026-10-30"');
    expect(enHtml).toMatch(/aria-current="page"[^>]*>[\s\S]*?2027-01/);
    expect(enHtml).toContain("Site identity in JSON-LD");
    expect(enHtml).not.toContain("data-historical-version");

    const nlData = methodologyPage("nl");
    const nlHtml = await renderRoute(
      "nl",
      "/nl/methodology",
      MethodologyRoute.options.component,
      nlData,
    );
    expect(nlHtml).toContain("Toegang en vindbaarheid");
    expect(nlHtml).toContain("Leesbare inhoud");
    expect(nlHtml).toContain("Interactie");
    expect(nlHtml).toContain("Agent-interfaces");
    expect(nlHtml).toContain("Toegangscontrole");
    expect(nlHtml).toContain(
      "Als de toegangscontrole faalt, kan de scanner de site niet lezen en krijgt de scan geen score, geen cijfer en geen positie.",
    );
  });

  it("keeps older methodology versions reachable as history and rejects unknown versions", async () => {
    const historical = methodologyPage("en", "2026-10-30");
    expect(historical).not.toBeNull();
    expect(historical?.version).toBe("2026-10-30");
    expect(historical?.scoring.version).toBe("2026-10-30");
    expect(historical?.scoring.weights).toHaveLength(5);
    expect(historical?.scoring.gradeBands[0]?.grade).toBe("A+");
    expect(methodologyPage("en", "1999-01-01")).toBeNull();

    const html = await renderRoute(
      "en",
      "/en/methodology/2026-10-30",
      MethodologyVersionRoute.options.component,
      historical,
    );
    expect(html).toContain('data-methodology-version="">Version 2026-10-30<');
    expect(html).toContain('data-historical-version=""');
    expect(html).toContain(
      "This is an earlier methodology version kept for reference. New scans use 2027-01.",
    );
    expect(html).toContain('href="/en/methodology"');
    expect(html).toMatch(/aria-current="page"[^>]*>[\s\S]*?2026-10-30/);
    expect(gradeTiles(html)[0]).toBe("A+ 95 to 100");
    expect(html).not.toContain('data-access-gate=""');

    const historicalHead = methodologyVersionHead(
      {
        context: { locale: "en", shell: defaultShellConfig },
        pathname: "/en/methodology/2026-10-30",
      },
      historical,
    );
    expect(historicalHead.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
    expect(historicalHead.links).toContainEqual({
      rel: "canonical",
      href: "https://isagentready.com/en/methodology/2026-10-30",
    });

    const missingHead = methodologyVersionHead(
      {
        context: { locale: "en", shell: defaultShellConfig },
        pathname: "/en/methodology/not-a-version",
      },
      undefined,
    );
    expect(missingHead.meta).toContainEqual({ name: "robots", content: "noindex, follow" });
    expect(missingHead.meta).toContainEqual({
      title: expect.stringContaining("Page not found"),
    });
    expect(JSON.stringify(missingHead.meta)).not.toContain("not-a-version");
    expect(missingHead.links?.find((link) => link?.rel === "canonical")?.href).not.toContain(
      "not-a-version",
    );
  });

  it("serves 2027-01 active, merged and retired checkpoints and updates sitemap ids", () => {
    const active = checkpointPage("en", "ia.robots-txt");
    expect(active.kind).toBe("found");
    if (active.kind === "found") {
      expect(active.data.definition.methodologyVersion).toBe("2027-01");
      expect(active.data.definition.lifecycle.retired).toBeNull();
      expect(active.data.definition.scoreRole).toBe("headline");
      expect(active.data.definition.category).toBe("access_discovery");
      const detailsHtml = renderToStaticMarkup(
        <DetailsSection definition={active.data.definition} />,
      );
      expect(detailsHtml).toContain("Headline score");
    }

    const gate = checkpointPage("en", "ia.bot-accessibility");
    expect(gate.kind).toBe("found");
    if (gate.kind === "found") {
      expect(gate.data.definition.scoreRole).toBe("gate");
      const detailsHtml = renderToStaticMarkup(
        <DetailsSection definition={gate.data.definition} />,
      );
      expect(detailsHtml).toContain("Access gate");
    }

    const hygiene = checkpointPage("en", "ia.https");
    expect(hygiene.kind).toBe("found");
    if (hygiene.kind === "found") {
      expect(hygiene.data.definition.scoreRole).toBe("hygiene");
      const detailsHtml = renderToStaticMarkup(
        <DetailsSection definition={hygiene.data.definition} />,
      );
      expect(detailsHtml).toContain("Web security hygiene");
    }

    const usagePref = checkpointPage("en", "ia.ai-training-token");
    expect(usagePref.kind).toBe("found");
    if (usagePref.kind === "found") {
      expect(usagePref.data.definition.scoreRole).toBe("usage_preference");
      expect(usagePref.data.definition.verify.rescan).toContain(
        "--checkpoint ia.ai-training-token",
      );
      const detailsHtml = renderToStaticMarkup(
        <DetailsSection definition={usagePref.data.definition} />,
      );
      expect(detailsHtml).toContain("AI usage preference");
    }

    const merged = checkpointPage("en", "ia.site-identity-schema");
    expect(merged.kind).toBe("found");
    if (merged.kind === "found") {
      expect(merged.data.definition.methodologyVersion).toBe("2027-01");
      expect(merged.data.definition.name).toBe("Site identity in JSON-LD");
      expect(merged.data.definition.verify.rescan).toContain(
        "--checkpoint ia.site-identity-schema",
      );
      expect(merged.data.practices.length).toBeGreaterThan(0);
      const headerHtml = renderToStaticMarkup(
        <CheckpointHeader locale="en" definition={merged.data.definition} />,
      );
      expect(headerHtml).toContain(">ia.site-identity-schema</span>");
      expect(headerHtml).not.toContain("(ia.site-identity-schema)");
      const fixHtml = renderToStaticMarkup(
        <FixSection locale="en" definition={merged.data.definition} />,
      );
      expect(fixHtml).toContain('href="/en/tools/structured-data-validator"');
    }

    const retired = checkpointPage("en", "ia.json-ld");
    expect(retired.kind).toBe("found");
    if (retired.kind === "found") {
      expect(retired.data.definition.lifecycle.retired).toBe("2027-01");
      expect(retired.data.definition.category).toBeNull();
      expect(retired.data.definition.lifecycle.replacedBy).toEqual({
        id: "ia.site-identity-schema",
        name: "Site identity in JSON-LD",
      });
      const retiredHtml = renderToStaticMarkup(
        <RetiredNote
          locale="en"
          retired={retired.data.definition.lifecycle.retired}
          replacedBy={retired.data.definition.lifecycle.replacedBy}
        />,
      );
      expect(retiredHtml).toContain('href="/en/methodology/checkpoints/ia.site-identity-schema"');
      expect(retiredHtml).toContain("Site identity in JSON-LD");
    }

    expect(checkpointPage("en", "te.7")).toEqual({
      kind: "redirect",
      id: "ia.ai-training-token",
    });
    expect(checkpointPage("en", "1.10")).toEqual({
      kind: "redirect",
      id: "ia.content-usage",
    });
    expect(checkpointPage("en", "te.6")).toEqual({
      kind: "redirect",
      id: "ia.content-usage",
    });
    expect(checkpointPage("en", "2.1")).toEqual({
      kind: "redirect",
      id: "ia.json-ld",
    });

    const ids = currentCheckpointIds();
    expect(ids).toContain("ia.site-identity-schema");
    expect(ids).toContain("ia.semantic-structure");
    expect(ids).not.toContain("ia.json-ld");
    expect(ids).not.toContain("ia.agents-md");
  });

  it("renders scoring weights as a valid dl with direct dt and dd children inside each group", async () => {
    const data = methodologyPage("en");
    expect(data).not.toBeNull();
    const html = await renderRoute(
      "en",
      "/en/methodology",
      MethodologyRoute.options.component,
      data,
    );
    const weightsMatch = /id="methodology-weights"[\s\S]*?<dl[^>]*>([\s\S]*?)<\/dl>/.exec(html);
    expect(weightsMatch).not.toBeNull();
    const dlBody = weightsMatch?.[1] ?? "";
    expect(dlBody).not.toMatch(/<div[^>]*>\s*<div[^>]*>\s*<dt/);
    expect(dlBody).toMatch(/<div[^>]*>\s*<dt/);
  });
});
