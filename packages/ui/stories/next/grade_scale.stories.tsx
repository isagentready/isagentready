import type { ReactElement } from "react";
import { GradeScale } from "../../src/features/grade-scale.tsx";
import { gradeBands202701, gradeLabel } from "./fixtures.ts";

export default {
  title: "Next/Grade Scale",
  component: GradeScale,
  parameters: {
    docs: {
      description: {
        component: "The grade bands of a methodology as one bar, with the score marked.",
      },
    },
  },
};

export const GradeA = {
  render: (): ReactElement => (
    <div className="max-w-sm">
      <GradeScale bands={gradeBands202701} score={96} label={gradeLabel} />
    </div>
  ),
};

export const GradeC = {
  render: (): ReactElement => (
    <div className="max-w-sm">
      <GradeScale bands={gradeBands202701} score={69} label={gradeLabel} />
    </div>
  ),
};

export const Compact = {
  render: (): ReactElement => (
    <div className="w-48">
      <GradeScale bands={gradeBands202701} score={96} label={gradeLabel} compact />
    </div>
  ),
};

export const NoScore = {
  render: (): ReactElement => (
    <div className="max-w-sm">
      <GradeScale bands={gradeBands202701} score={null} label={gradeLabel} />
    </div>
  ),
};
