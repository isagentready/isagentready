import type { ReactElement } from "react";
import { ScoreComposition } from "../../src/features/score-composition.tsx";
import { compositionText, gradeCComposition, scoredComposition } from "./fixtures.ts";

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
