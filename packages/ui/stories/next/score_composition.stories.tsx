import type { ReactElement } from "react";
import { CategoryTiles, ScoreComposition } from "../../src/features/score-composition.tsx";
import { compositionText, gradeCComposition, scoredComposition } from "./fixtures.ts";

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
  render: (): ReactElement => (
    <CategoryTiles
      label="Category scores"
      tiles={[
        {
          id: "access_discovery",
          label: "Access and discovery",
          score: 0,
          stateText: "n/a",
          band: "red",
          href: "#cat-access_discovery",
          accessibleLabel: "Access and discovery: 0 of 100",
        },
        {
          id: "readable_content",
          label: "Readable content",
          score: 62,
          stateText: "n/a",
          band: "orange",
          href: "#cat-readable_content",
          accessibleLabel: "Readable content: 62 of 100",
        },
        {
          id: "interaction",
          label: "Interaction",
          score: 91,
          stateText: "n/a",
          band: "green",
          href: "#cat-interaction",
          accessibleLabel: "Interaction: 91 of 100",
        },
        {
          id: "agent_interfaces",
          label: "Agent interfaces",
          score: null,
          stateText: "n/a",
          band: null,
          href: "#cat-agent_interfaces",
          accessibleLabel: "Agent interfaces: n/a of 100",
        },
      ]}
    />
  ),
};
