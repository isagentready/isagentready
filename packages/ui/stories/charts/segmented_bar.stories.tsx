import type { ReactElement } from "react";
import { SegmentedBar } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

export default {
  title: "Charts/Segmented Bar",
  component: SegmentedBar,
  parameters: {
    docs: {
      description: {
        component:
          "Horizontal stacked bar with colored segments \u2014 category breakdowns, score distributions, checkpoint status.",
      },
    },
  },
};

export const CategoryWeights = group(0, (): ReactElement => (
  <>
    <SegmentedBar
      id="segmented-bar-category-weights-weights"
      height={32}
      segments={[
        { color: "discovery", label: "AI Discovery", value: 30 },
        { color: "search", label: "Structured Data", value: 25 },
        { color: "semantics", label: "Semantics", value: 15 },
        { color: "protocols", label: "Agent Protocols", value: 15 },
        { color: "security", label: "Security", value: 15 },
      ]}
      showPercent
      showValues
    />
  </>
));

export const CheckpointStatus = group(1, (): ReactElement => (
  <>
    <SegmentedBar
      id="segmented-bar-checkpoint-status-bol-com"
      height={32}
      segments={[
        { color: "teal", label: "Passed", value: 28 },
        { color: "gold", label: "Partial", value: 6 },
        { color: "coral", label: "Failed", value: 4 },
      ]}
      showValues
    />
    <SegmentedBar
      id="segmented-bar-checkpoint-status-nos-nl"
      height={32}
      segments={[
        { color: "teal", label: "Passed", value: 15 },
        { color: "gold", label: "Partial", value: 12 },
        { color: "coral", label: "Failed", value: 11 },
      ]}
      showValues
    />
    <SegmentedBar
      id="segmented-bar-checkpoint-status-example-nl"
      height={32}
      segments={[
        { color: "teal", label: "Passed", value: 5 },
        { color: "gold", label: "Partial", value: 8 },
        { color: "coral", label: "Failed", value: 25 },
      ]}
      showValues
    />
  </>
));

export const ScoreBreakdown = group(2, (): ReactElement => (
  <>
    <SegmentedBar
      id="segmented-bar-score-breakdown-bol-scores"
      height={40}
      segments={[
        { color: "discovery", label: "AI Discovery", value: 85 },
        { color: "search", label: "Structured Data", value: 72 },
        { color: "semantics", label: "Semantics", value: 60 },
        { color: "protocols", label: "Protocols", value: 45 },
        { color: "security", label: "Security", value: 90 },
      ]}
      showPercent
      showValues
    />
  </>
));

export const ScoreColor = group(3, (): ReactElement => (
  <>
    <SegmentedBar
      id="segmented-bar-score-color-ranking-distribution"
      height={36}
      segments={[
        { color: "teal", label: "Green (70-100)", value: 12 },
        { color: "gold", label: "Orange (40-69)", value: 28 },
        { color: "coral", label: "Red (0-39)", value: 10 },
      ]}
      showPercent
      showValues
    />
  </>
));

export const Thickness = group(4, (): ReactElement => (
  <>
    <SegmentedBar
      id="segmented-bar-thickness-thin"
      barRadius={4}
      height={16}
      segments={[
        { color: "teal", label: "Pass", value: 28 },
        { color: "gold", label: "Partial", value: 6 },
        { color: "coral", label: "Fail", value: 4 },
      ]}
      showLabels={false}
    />
    <SegmentedBar
      id="segmented-bar-thickness-medium"
      height={32}
      segments={[
        { color: "teal", label: "Pass", value: 28 },
        { color: "gold", label: "Partial", value: 6 },
        { color: "coral", label: "Fail", value: 4 },
      ]}
      showValues
    />
    <SegmentedBar
      id="segmented-bar-thickness-thick"
      barRadius={12}
      height={48}
      segments={[
        { color: "teal", label: "Pass", value: 28 },
        { color: "gold", label: "Partial", value: 6 },
        { color: "coral", label: "Fail", value: 4 },
      ]}
      showValues
    />
  </>
));

export const Options = group(5, (): ReactElement => (
  <>
    <SegmentedBar
      id="segmented-bar-options-no-legend"
      height={24}
      segments={[
        { color: "discovery", label: "Discovery", value: 30 },
        { color: "search", label: "Structured", value: 25 },
        { color: "semantics", label: "Semantics", value: 15 },
        { color: "protocols", label: "Protocols", value: 15 },
        { color: "security", label: "Security", value: 15 },
      ]}
      showLabels={false}
    />
    <SegmentedBar
      id="segmented-bar-options-no-gap"
      gap={0}
      height={32}
      segments={[
        { color: "teal", label: "Pass", value: 28 },
        { color: "gold", label: "Partial", value: 6 },
        { color: "coral", label: "Fail", value: 4 },
      ]}
      showValues
    />
  </>
));
