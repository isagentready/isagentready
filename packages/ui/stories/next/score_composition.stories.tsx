import type { ReactElement } from "react";
import {
  CategoryTiles,
  EarnedBar,
  ScoreComposition,
} from "../../src/features/score-composition.tsx";
import {
  categoryTiles,
  compositionText,
  gradeCComposition,
  scoredComposition,
} from "./fixtures.ts";

const dutchSteps: Readonly<Record<string, string>> = {
  find: "Vinden",
  read: "Lezen",
  act: "Handelen",
};

export default {
  title: "Next/Score Composition",
  component: ScoreComposition,
  parameters: {
    docs: {
      description: {
        component:
          "How the headline score is built: one bar of 100 points grouped by step, and a table with the percentage, the grade and the lost points of each category.",
      },
    },
  },
};

export const Scored = {
  render: (): ReactElement => (
    <div className="max-w-xl">
      <ScoreComposition groups={scoredComposition} {...compositionText} />
    </div>
  ),
};

export const CategoryNotApplicable = {
  render: (): ReactElement => (
    <div className="max-w-xl">
      <ScoreComposition groups={gradeCComposition} {...compositionText} />
    </div>
  ),
};

/** Dutch step names in a phone column: the narrow "Handelen" group shows its icon only. */
export const NarrowStepDutch = {
  render: (): ReactElement => (
    <div className="max-w-[358px]">
      <ScoreComposition
        groups={gradeCComposition.map((group) => ({
          ...group,
          label: dutchSteps[group.id] ?? group.label,
        }))}
        {...compositionText}
      />
    </div>
  ),
};

export const Tiles = {
  render: (): ReactElement => <CategoryTiles label="Category scores" tiles={categoryTiles} />,
};

export const Earned = {
  render: (): ReactElement => (
    <EarnedBar
      categories={categoryTiles.flatMap(({ points, ...tile }) =>
        points === null
          ? []
          : [{ ...tile, ...points, points: `${points.earned} / ${points.max} pts` }],
      )}
    />
  ),
};
