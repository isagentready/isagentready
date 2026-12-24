import type { ReactElement } from "react";
import { legacyScale, ScoreGauge } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

export default {
  title: "Charts/Score Gauge",
  component: ScoreGauge,
  parameters: {
    docs: {
      description: {
        component:
          "Animated arc gauge for overall scan score display. Score colors and multiple sizes (ISA-39).",
      },
    },
  },
};

export const Sizes = group(0, (): ReactElement => (
  <>
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-sizes-lg"
      label="Overall Score"
      showGrade
      size="lg"
      value={78}
    />
    <ScoreGauge scale={legacyScale} id="score-gauge-sizes-md" label="Score" size="md" value={78} />
    <ScoreGauge scale={legacyScale} id="score-gauge-sizes-sm" size="sm" value={78} />
    <ScoreGauge scale={legacyScale} id="score-gauge-sizes-xs" size="xs" value={78} />
  </>
));

export const ScoreColor = group(1, (): ReactElement => (
  <>
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-score-color-green"
      label="bol.com"
      showGrade
      size="lg"
      value={82}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-score-color-orange"
      label="nos.nl"
      showGrade
      size="lg"
      value={52}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-score-color-red"
      label="example.nl"
      showGrade
      size="lg"
      value={18}
    />
  </>
));

export const CategoryScores = group(2, (): ReactElement => (
  <>
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-category-scores-discovery"
      color="violet"
      label="Discovery"
      size="md"
      value={85}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-category-scores-structured"
      color="cyan"
      label="Structured"
      size="md"
      value={72}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-category-scores-semantics"
      color="teal"
      label="Semantics"
      size="md"
      value={60}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-category-scores-protocols"
      color="gold"
      label="Protocols"
      size="md"
      value={45}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-category-scores-security"
      color="coral"
      label="Security"
      size="md"
      value={90}
    />
  </>
));

export const LetterGrades = group(3, (): ReactElement => (
  <>
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-letter-grades-a-plus"
      showGrade
      size="md"
      value={97}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-letter-grades-a"
      showGrade
      size="md"
      value={85}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-letter-grades-b"
      showGrade
      size="md"
      value={68}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-letter-grades-c"
      showGrade
      size="md"
      value={48}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-letter-grades-d"
      showGrade
      size="md"
      value={28}
    />
    <ScoreGauge
      scale={legacyScale}
      id="score-gauge-letter-grades-f"
      showGrade
      size="md"
      value={12}
    />
  </>
));
