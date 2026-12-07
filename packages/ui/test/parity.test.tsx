import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import type { PhoenixStory } from "../stories/support.tsx";
import { normalizeHtml } from "./html.ts";
import { knownDifferences } from "./known-differences.ts";

const fixtureRoot = path.join(import.meta.dirname, "fixtures/phoenix");

const storyModules = import.meta.glob<Readonly<Record<string, unknown>>>(
  "../stories/**/*.stories.tsx",
  {
    eager: true,
  },
);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const isPhoenixStory = (value: unknown): value is PhoenixStory =>
  isRecord(value) &&
  typeof value["render"] === "function" &&
  isRecord(value["parameters"]) &&
  isRecord(value["parameters"]["phoenix"]) &&
  typeof value["parameters"]["phoenix"]["group"] === "number";

/** The story name from a module path: `../stories/atoms/badge.stories.tsx` gives `atoms/badge`. */
const storyName = (modulePath: string): string =>
  modulePath.replace("../stories/", "").replace(".stories.tsx", "");

const readGroups = (story: string): ReadonlyArray<string> | null => {
  const file = path.join(fixtureRoot, `${story}.json`);
  const source: unknown = JSON.parse(readFileSync(file, "utf8"));
  const groups = isRecord(source) ? source["groups"] : undefined;
  return Array.isArray(groups) && groups.every((group) => typeof group === "string")
    ? groups
    : null;
};

/**
 * The folder of the stories of components that have no Phoenix source: the
 * result view of report contract 4.0. Their own tests cover them.
 */
const typescriptOnly = "next/";

const stories = Object.entries(storyModules)
  .filter(([modulePath]) => !storyName(modulePath).startsWith(typescriptOnly))
  .map(([modulePath, module]) => ({
    story: storyName(modulePath),
    groups: Object.values(module)
      .filter(isPhoenixStory)
      .toSorted((left, right) => left.parameters.phoenix.group - right.parameters.phoenix.group),
  }))
  .toSorted((left, right) => (left.story < right.story ? -1 : 1));

/**
 * The stories without a Phoenix reference, each with a marker that every variation group renders.
 * The Phoenix radar story fails to render. Phoenix has no pill navigation story and no ranking
 * row of methodology 2027-01.
 */
const withoutReference: ReadonlyMap<string, string> = new Map([
  ["atoms/pill_nav", 'aria-current="true"'],
  ["charts/radar_chart", 'role="group"'],
  ["features/ranking_row", "data-not-applicable"],
]);

describe.each(
  stories.flatMap(({ story, groups }) => {
    const marker = withoutReference.get(story);
    return marker === undefined ? [] : [{ story, groups, marker }];
  }),
)("$story", ({ groups, marker }) => {
  it("renders each variation group without a Phoenix reference", () => {
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      const html = renderToStaticMarkup(group.render());
      expect(html, `group ${group.parameters.phoenix.group}`).toContain(marker);
    }
  });
});

describe.each(stories.filter(({ story }) => !withoutReference.has(story)))(
  "$story",
  ({ story, groups }) => {
    const expected = readGroups(story);

    it("renders each variation group like Phoenix", () => {
      expect(groups.map((group) => group.parameters.phoenix.group)).toEqual(
        (expected ?? []).map((_, index) => index),
      );
      for (const group of groups) {
        const index = group.parameters.phoenix.group;
        const matches = knownDifferences.filter(
          (difference) =>
            (difference.story === story || difference.story === "*") &&
            (difference.group === "all" || difference.group === index),
        );
        const uncompared = matches.find((difference) => difference.phoenix === undefined);
        const rewrite = (html: string): string =>
          matches.reduce((result, difference) => difference.phoenix?.(result) ?? result, html);
        const actual = normalizeHtml(renderToStaticMarkup(group.render()));
        const reference = normalizeHtml(rewrite(expected?.[index] ?? ""));
        if (uncompared !== undefined) {
          expect(
            actual,
            `group ${index} is a known difference: remove the entry when it matches`,
          ).not.toBe(reference);
        } else {
          expect(actual, `group ${index}`).toBe(reference);
        }
      }
    });
  },
);
