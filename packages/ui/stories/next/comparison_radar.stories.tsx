import type { ReactElement } from "react";
import { ComparisonRadarChart } from "../../src/charts/charts.tsx";

/** The five category axes with the scan weights. */
const categoryAxes = (
  discovery: number,
  search: number,
  semantics: number,
  protocols: number,
  security: number,
): ReadonlyArray<{ readonly axis: string; readonly value: number; readonly weight: number }> => [
  { axis: "AI Discovery", value: discovery, weight: 30 },
  { axis: "Structured Data", value: search, weight: 25 },
  { axis: "Semantics", value: semantics, weight: 15 },
  { axis: "Agent Protocols", value: protocols, weight: 15 },
  { axis: "Security", value: security, weight: 15 },
];

export default {
  title: "Next/Comparison Radar",
  component: ComparisonRadarChart,
  parameters: {
    docs: {
      description: {
        component: "Two radar polygons on one grid, for the category scores of two sites.",
      },
    },
  },
};

export const TwoSites = {
  render: (): ReactElement => (
    <div className="w-full max-w-xl">
      <ComparisonRadarChart
        id="comparison-radar-two-sites"
        data1={categoryAxes(92, 85, 78, 64, 95)}
        data2={categoryAxes(58, 41, 66, 22, 80)}
        domain1="isagentready.com"
        domain2="isagentready.nl"
      />
    </div>
  ),
};
