import type { ReactElement } from "react";
import { legacyScale, SegmentedGauge } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

/** The five category segments with the scan weights, in the order of the Phoenix story. */
const categorySegments = (
  discovery: number,
  search: number,
  semantics: number,
  api: number,
  security: number,
): ReadonlyArray<{
  readonly color: string;
  readonly label: string;
  readonly max: number;
  readonly value: number;
  readonly weight: number;
}> => [
  { color: "discovery", label: "AI Discovery", max: 100, value: discovery, weight: 30 },
  { color: "search", label: "Structured Data", max: 100, value: search, weight: 25 },
  { color: "semantics", label: "Semantics", max: 100, value: semantics, weight: 15 },
  { color: "protocols", label: "Protocols", max: 100, value: api, weight: 15 },
  { color: "security", label: "Security", max: 100, value: security, weight: 15 },
];

export default {
  title: "Charts/Segmented Gauge",
  component: SegmentedGauge,
  parameters: {
    docs: {
      description: {
        component:
          "Multi-segment arc gauge showing category contributions to overall score. Continuous arc with rounded ends.",
      },
    },
  },
};

export const ScanResults = group(0, (): ReactElement => (
  <>
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-scan-results-bol-com"
      label="bol.com"
      segments={categorySegments(85, 72, 60, 45, 90)}
      showGrade
      size="lg"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-scan-results-nos-nl"
      label="nos.nl"
      segments={categorySegments(55, 68, 45, 20, 55)}
      showGrade
      size="lg"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-scan-results-example-nl"
      label="example.nl"
      segments={categorySegments(15, 30, 25, 5, 35)}
      showGrade
      size="lg"
    />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-sizes-xl"
      label="Overall"
      segments={categorySegments(85, 72, 60, 45, 90)}
      showGrade
      size="xl"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-sizes-lg"
      label="Score"
      segments={categorySegments(85, 72, 60, 45, 90)}
      size="lg"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-sizes-md"
      label="Score"
      segments={categorySegments(85, 72, 60, 45, 90)}
      size="md"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-sizes-sm"
      segments={categorySegments(85, 72, 60, 45, 90)}
      showLegend={false}
      size="sm"
    />
  </>
));

export const EqualWeights = group(2, (): ReactElement => (
  <>
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-equal-weights-three-segments"
      label="Checkpoints"
      segments={[
        { color: "teal", label: "Passed", max: 38, value: 28 },
        { color: "gold", label: "Partial", max: 38, value: 6 },
        { color: "coral", label: "Failed", max: 38, value: 4 },
      ]}
      size="lg"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-equal-weights-two-segments"
      label="Compliance"
      segments={[
        { color: "teal", label: "Compliant", max: 38, value: 32 },
        { color: "coral", label: "Non-compliant", max: 38, value: 6 },
      ]}
      size="lg"
    />
  </>
));

export const Options = group(3, (): ReactElement => (
  <>
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-options-no-legend"
      label="Score"
      segments={categorySegments(85, 72, 60, 45, 90)}
      showGrade
      showLegend={false}
      size="lg"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-options-all-perfect"
      label="Perfect"
      segments={categorySegments(100, 100, 100, 100, 100)}
      showGrade
      size="lg"
    />
    <SegmentedGauge
      scale={legacyScale}
      id="segmented-gauge-options-all-low"
      label="Poor"
      segments={categorySegments(10, 15, 5, 8, 12)}
      showGrade
      size="lg"
    />
  </>
));
