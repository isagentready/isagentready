/**
 * Edge cases of the result presenter and of the stored-scan projection. A
 * mutation run found each case without a test.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import { headlineProjection, storedSurfaces } from "../src/generation.ts";
import { type PresentableReport, present } from "../src/presenter.ts";
import { buildV4 } from "../src/v4.ts";
import { builder, catalog } from "./support/builder.ts";
import { scan2027 } from "./support/scan-2027.ts";
import { catalogTexts } from "./support/texts.ts";

/** The presenter accepts the partial maps of the Elixir tests. */
const report = (value: PresentableReport): PresentableReport => value;

describe("result presenter", () => {
  it("shows a checkpoint with an unknown status as skipped, not as failed", () => {
    const view = present(
      report({
        categories: [
          { id: "discovery", percentage: 50, checkpoints: [{ id: "1.1", status: "unknown" }] },
        ],
        issues: [],
      }),
    );
    expect(view.categories[0]?.checkpoints[0]?.status).toBe("skip");
    expect([view.stats.failed, view.stats.skipped]).toEqual([0, 1]);
  });

  it("does not rank a category without a percentage", () => {
    const view = present(
      report({
        categories: [
          { id: "discovery", percentage: 40 },
          { id: "security", applicable_score: 10, applicable_max_score: 10 },
        ],
        issues: [],
      }),
    );
    expect([view.strongest_category?.id, view.weakest_category?.id]).toEqual([
      "discovery",
      "discovery",
    ]);
  });

  it("does not list an issue with a negative score delta as an action", () => {
    const view = present(
      report({
        categories: [{ id: "discovery", percentage: 50 }],
        issues: [{ id: "1.1", score_impact: { score_delta: -3, exact_score_delta: -3 } }],
      }),
    );
    expect(view.actions).toEqual([]);
  });
});

describe("the stored-scan projection", () => {
  it("reads the detected surfaces of a scan, and falls back to the website", () => {
    const scan = scan2027();
    expect(
      storedSurfaces({ ...scan, surface_classification: { surfaces: ["website", "api", 3] } }),
    ).toEqual(["website", "api"]);
    expect(storedSurfaces({ ...scan, surface_classification: null })).toEqual(["website"]);
  });

  it("orders the highlights of a category by status, then by points, then by stable id", () => {
    const v4 = Result.getOrThrow(
      buildV4(
        builder,
        { texts: catalogTexts, catalog },
        scan2027({
          "1.3": { status: "fail" },
          "1.1": { status: "fail" },
          "1.2": { status: "fail" },
        }),
        "example.com",
        { locale: "en" },
      ),
    );
    const access = Arr.findFirst(
      headlineProjection(v4).headline.categories,
      (category) => category.id === "access_discovery",
    );
    expect(
      access._tag === "Some"
        ? Arr.map(access.value.highlights, ([id, status]) => [id, status])
        : [],
    ).toEqual([
      ["ia.ai-crawler-directives", "fail"],
      ["ia.robots-txt", "fail"],
      ["ia.xml-sitemap", "fail"],
      ["ia.meta-robots", "pass"],
    ]);
    // 4.22 (5 points) comes before 4.20 (15 points) in the methodology and by stable id.
    const interfaces = Result.getOrThrow(
      buildV4(
        builder,
        { texts: catalogTexts, catalog },
        {
          ...scan2027({ "4.22": { status: "fail" }, "4.20": { status: "fail" } }),
          surface_classification: { surfaces: ["website", "api", "mcp"] },
        },
        "example.com",
        { locale: "en" },
      ),
    );
    const agent = Arr.findFirst(
      headlineProjection(interfaces).headline.categories,
      (category) => category.id === "agent_interfaces",
    );
    expect(
      agent._tag === "Some" ? Arr.map(agent.value.highlights, ([id]) => id).slice(0, 2) : [],
    ).toEqual(["ia.mcp-live", "ia.api-errors"]);
  });
});
