import type { ReactElement } from "react";
import { BarChart } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

export default {
  title: "Charts/Bar Chart",
  component: BarChart,
  parameters: {
    docs: {
      description: {
        component: "Vertical bar chart with stagger animations, gradient fills, and hover effects.",
      },
    },
  },
};

export const CategoryScores = group(0, (): ReactElement => (
  <>
    <BarChart
      id="bar-chart-category-scores-scan-result"
      color="teal"
      data={[
        { active: true, label: "Discovery", value: 85 },
        { label: "Structured", value: 72 },
        { label: "Semantics", value: 60 },
        { label: "Protocols", value: 45 },
        { active: true, label: "Security", value: 90 },
      ]}
      height={240}
      showValues
    />
  </>
));

export const CheckpointStatus = group(1, (): ReactElement => (
  <>
    <BarChart
      id="bar-chart-checkpoint-status-passed"
      color="teal"
      data={[
        { active: true, label: "Discovery", value: 6 },
        { label: "Structured", value: 5 },
        { label: "Semantics", value: 4 },
        { label: "Protocols", value: 2 },
        { active: true, label: "Security", value: 9 },
      ]}
      height={200}
      showValues
    />
    <BarChart
      id="bar-chart-checkpoint-status-failed"
      color="coral"
      data={[
        { label: "Discovery", value: 1 },
        { active: true, label: "Structured", value: 2 },
        { active: true, label: "Semantics", value: 3 },
        { active: true, label: "Protocols", value: 4 },
        { label: "Security", value: 2 },
      ]}
      height={200}
      showValues
    />
  </>
));

export const SiteComparison = group(2, (): ReactElement => (
  <>
    <BarChart
      id="bar-chart-site-comparison-top-sites"
      color="teal"
      data={[
        { active: true, label: "bol.com", value: 82 },
        { label: "coolblue.nl", value: 76 },
        { label: "ing.nl", value: 68 },
        { label: "nos.nl", value: 55 },
        { label: "ah.nl", value: 48 },
        { label: "ns.nl", value: 35 },
      ]}
      height={240}
      showValues
    />
  </>
));

export const Colors = group(3, (): ReactElement => (
  <>
    <BarChart
      id="bar-chart-colors-violet"
      color="violet"
      data={[
        { active: true, label: "robots.txt", value: 15 },
        { label: "sitemap", value: 10 },
        { label: "llms.txt", value: 0 },
        { active: true, label: "meta robots", value: 10 },
        { active: true, label: "AI crawlers", value: 15 },
      ]}
      height={200}
      showValues
    />
    <BarChart
      id="bar-chart-colors-gold"
      color="gold"
      data={[
        { label: "WebMCP", value: 0 },
        { label: "A2A", value: 0 },
        { active: true, label: "MCP", value: 10 },
        { active: true, label: "OpenAPI", value: 20 },
        { label: "agents.json", value: 0 },
        { label: "Schema API", value: 15 },
      ]}
      height={200}
      showValues
    />
  </>
));

export const Options = group(4, (): ReactElement => (
  <>
    <BarChart
      id="bar-chart-options-no-grid"
      color="teal"
      data={[
        { active: true, label: "Pass", value: 28 },
        { label: "Partial", value: 6 },
        { label: "Fail", value: 4 },
      ]}
      height={180}
      showGrid={false}
      showValues
    />
    <BarChart
      id="bar-chart-options-percent-format"
      color="coral"
      data={[
        { active: true, label: "Discovery", value: 30 },
        { label: "Structured", value: 25 },
        { label: "Semantics", value: 15 },
        { label: "Protocols", value: 15 },
        { label: "Security", value: 15 },
      ]}
      height={200}
      showValues
      valueFormat="percent"
    />
  </>
));
