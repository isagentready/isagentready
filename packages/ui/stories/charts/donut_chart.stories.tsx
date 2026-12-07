import type { ReactElement } from "react";
import { DonutChart } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

export default {
  title: "Charts/Donut Chart",
  component: DonutChart,
  parameters: {
    docs: {
      description: {
        component: "Donut/ring chart with animated segments, hover effects, and optional legend.",
      },
    },
  },
};

export const Scanner = group(0, (): ReactElement => (
  <>
    <DonutChart
      id="donut-chart-scanner-category-weights"
      height={320}
      segments={[
        { color: "violet", label: "AI Discovery", value: 30 },
        { color: "cyan", label: "Structured Data", value: 25 },
        { color: "teal", label: "Semantics", value: 15 },
        { color: "gold", label: "Agent Protocols", value: 15 },
        { color: "coral", label: "Security", value: 15 },
      ]}
      showLegend
      showTotal
      totalLabel="Total Weight"
    />
    <DonutChart
      id="donut-chart-scanner-checkpoint-status"
      height={300}
      segments={[
        { color: "teal", label: "Pass", value: 24 },
        { color: "gold", label: "Partial", value: 8 },
        { color: "coral", label: "Fail", value: 6 },
      ]}
      showTotal
      totalLabel="Checks"
    />
  </>
));

export const Rankings = group(1, (): ReactElement => (
  <>
    <DonutChart
      id="donut-chart-rankings-score-color"
      height={300}
      segments={[
        { color: "teal", label: "Green (70-100)", value: 18 },
        { color: "gold", label: "Orange (40-69)", value: 47 },
        { color: "coral", label: "Red (0-39)", value: 35 },
      ]}
      showTotal
      totalLabel="Sites"
    />
  </>
));

export const Options = group(2, (): ReactElement => (
  <>
    <DonutChart
      id="donut-chart-options-thin-ring"
      height={260}
      innerRadiusRatio={0.8}
      segments={[
        { color: "violet", label: "AI Discovery", value: 30 },
        { color: "cyan", label: "Structured Data", value: 25 },
        { color: "teal", label: "Semantics", value: 15 },
        { color: "gold", label: "Agent Protocols", value: 15 },
        { color: "coral", label: "Security", value: 15 },
      ]}
      totalLabel="Weight"
    />
    <DonutChart
      id="donut-chart-options-thick-ring"
      height={260}
      innerRadiusRatio={0.45}
      segments={[
        { color: "violet", label: "AI Discovery", value: 30 },
        { color: "cyan", label: "Structured Data", value: 25 },
        { color: "teal", label: "Semantics", value: 15 },
        { color: "gold", label: "Agent Protocols", value: 15 },
        { color: "coral", label: "Security", value: 15 },
      ]}
      totalLabel="Weight"
    />
    <DonutChart
      id="donut-chart-options-no-legend"
      height={240}
      segments={[
        { color: "teal", label: "Pass", value: 24 },
        { color: "gold", label: "Partial", value: 8 },
        { color: "coral", label: "Fail", value: 6 },
      ]}
      showLegend={false}
      showTotal={false}
    />
    <DonutChart
      id="donut-chart-options-large-pad"
      cornerRadius={6}
      height={260}
      padAngle={0.08}
      segments={[
        { color: "teal", label: "Pass", value: 24 },
        { color: "gold", label: "Partial", value: 8 },
        { color: "coral", label: "Fail", value: 6 },
      ]}
      totalLabel="Checks"
    />
  </>
));
