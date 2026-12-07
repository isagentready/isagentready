import type { ReactElement } from "react";
import { RankingRow, type RankingCategory } from "../../src/features/ranking-row.tsx";
import { group } from "../support.tsx";

/** The four categories of methodology 2027-01. `null` marks a category that does not apply. */
const headline = (
  access: number,
  readable: number,
  interaction: number,
  interfaces: number | null,
): ReadonlyArray<RankingCategory> => [
  {
    category: "access-discovery",
    label: "Access and discovery",
    shortLabel: "Access and discovery",
    score: access,
    weight: 35,
    grade: "A",
    band: "green",
  },
  {
    category: "readable-content",
    label: "Readable content",
    shortLabel: "Readable content",
    score: readable,
    weight: 35,
    grade: "B",
    band: "green",
  },
  {
    category: "interaction",
    label: "Interaction",
    shortLabel: "Interaction",
    score: interaction,
    weight: 15,
    grade: "C",
    band: "orange",
  },
  {
    category: "agent-interfaces",
    label: "Agent interfaces",
    shortLabel: "Agent interfaces",
    score: interfaces,
    weight: 15,
    grade: interfaces === null ? null : "A",
    band: interfaces === null ? undefined : "green",
  },
];

export default {
  title: "Features/Ranking Row",
  component: RankingRow,
  parameters: {
    docs: {
      description: {
        component:
          "A ranked website with its score, its grade and the categories of methodology 2027-01. A category that does not apply keeps an empty slot, so the columns of all rows align.",
      },
    },
  },
};

export const Headline = group(0, (): ReactElement => (
  <div className="flex flex-col gap-2">
    <RankingRow
      rank={1}
      domain="example.com"
      score={96}
      grade="A"
      band="green"
      categories={headline(100, 95, 90, 99)}
      href="/en/scan/example.com"
    />
    <RankingRow
      rank={2}
      domain="example.org"
      score={68}
      grade="C"
      band="orange"
      categories={headline(56, 69, 100, null)}
      highlightCategory="interaction"
      href="/en/scan/example.org"
    />
    <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
      <RankingRow
        rank={1}
        domain="example.com"
        score={96}
        grade="A"
        band="green"
        size="compact"
        surface="default"
        categories={headline(100, 95, 90, 99)}
        href="/en/scan/example.com"
      />
      <RankingRow
        rank={2}
        domain="example.org"
        score={68}
        grade="C"
        band="orange"
        size="compact"
        surface="default"
        categories={headline(56, 69, 100, null)}
        href="/en/scan/example.org"
      />
    </div>
  </div>
));
