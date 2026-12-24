import type { ComponentProps, ReactElement } from "react";
import { RadarChart, type RadarPoint, withBands } from "../../src/charts/charts.tsx";
import { legacyScoreBands } from "../../src/lib/helpers.tsx";
import { group } from "../support.tsx";

/** The five category axes with the scan weights, in the order of the Phoenix story. */
const categoryAxes = (
  discovery: number,
  search: number,
  semantics: number,
  api: number,
  security: number,
): ReadonlyArray<{
  readonly axis: string;
  readonly color: string;
  readonly value: number;
  readonly weight: number;
}> => [
  { axis: "AI Discovery", color: "discovery", value: discovery, weight: 30 },
  { axis: "Structured Data", color: "search", value: search, weight: 25 },
  { axis: "Semantics", color: "semantics", value: semantics, weight: 15 },
  { axis: "Agent Protocols", color: "protocols", value: api, weight: 15 },
  { axis: "Security", color: "security", value: security, weight: 15 },
];

/**
 * The Phoenix story has no `aria_label`, which the component requires, so Phoenix cannot render
 * the story. The React story adds the label.
 */
const Radar = ({
  data,
  ...props
}: Omit<ComponentProps<typeof RadarChart>, "ariaLabel" | "data"> & {
  readonly data: ReadonlyArray<RadarPoint>;
}): ReactElement => (
  <RadarChart ariaLabel="Category scores" data={withBands(data, legacyScoreBands)} {...props} />
);

export default {
  title: "Charts/Radar Chart",
  component: RadarChart,
  parameters: {
    docs: {
      description: {
        component:
          "Radar/spider chart for visualizing the 5 scanner category scores with weighted axes (ISA-38).",
      },
    },
  },
};

export const ScanResults = group(0, (): ReactElement => (
  <>
    <Radar
      id="radar-chart-scan-results-bol"
      color="teal"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={360}
      showLabels
      showValues
      showWeights
    />
    <Radar
      id="radar-chart-scan-results-rijksoverheid"
      color="teal"
      data={categoryAxes(95, 88, 92, 42, 97)}
      height={360}
      showValues
      showWeights
    />
    <Radar
      id="radar-chart-scan-results-nos"
      color="coral"
      data={categoryAxes(25, 18, 55, 10, 45)}
      height={360}
      showValues
      showWeights
    />
    <Radar
      id="radar-chart-scan-results-coolblue"
      color="violet"
      data={categoryAxes(78, 85, 68, 12, 88)}
      height={360}
      showValues
      showWeights
    />
  </>
));

export const Colors = group(1, (): ReactElement => (
  <>
    <Radar
      id="radar-chart-colors-teal"
      color="teal"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={300}
    />
    <Radar
      id="radar-chart-colors-coral"
      color="coral"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={300}
    />
    <Radar
      id="radar-chart-colors-violet"
      color="violet"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={300}
    />
    <Radar
      id="radar-chart-colors-gold"
      color="gold"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={300}
    />
  </>
));

export const Options = group(2, (): ReactElement => (
  <>
    <Radar
      id="radar-chart-options-minimal"
      color="teal"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={240}
      showLabels={false}
      showValues={false}
    />
    <Radar
      id="radar-chart-options-dense-grid"
      color="teal"
      data={categoryAxes(85, 78, 72, 55, 92)}
      height={320}
      levels={10}
      showValues
    />
    <Radar
      id="radar-chart-options-high-opacity"
      color="teal"
      data={categoryAxes(85, 78, 72, 55, 92)}
      fillOpacity={0.45}
      height={320}
      showValues
    />
  </>
));
