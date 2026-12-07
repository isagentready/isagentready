import type { ReactElement } from "react";
import { SparklineChart } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

export default {
  title: "Charts/Sparkline Chart",
  component: SparklineChart,
  parameters: {
    docs: {
      description: { component: "Minimal inline sparkline for compact score trend visualization." },
    },
  },
};

export const ScoreTrends = group(0, (): ReactElement => (
  <>
    <SparklineChart
      id="sparkline-chart-score-trends-improving"
      color="teal"
      data={[42, 48, 52, 58, 62, 68, 72, 75, 78, 82, 85, 88]}
      height={40}
    />
    <SparklineChart
      id="sparkline-chart-score-trends-declining"
      color="coral"
      data={[85, 82, 78, 80, 75, 72, 68, 70, 62, 58, 55, 52]}
      height={40}
    />
    <SparklineChart
      id="sparkline-chart-score-trends-volatile"
      color="violet"
      data={[55, 72, 48, 78, 52, 68, 45, 75, 58, 82, 50, 70]}
      height={40}
    />
    <SparklineChart
      id="sparkline-chart-score-trends-stable"
      color="gold"
      data={[82, 85, 82, 84, 85, 82, 85, 84, 82, 85, 84, 85]}
      height={40}
    />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <SparklineChart
      id="sparkline-chart-sizes-compact"
      color="teal"
      data={[42, 48, 52, 58, 62, 68, 72, 75, 78, 82, 85, 88]}
      height={24}
      showEndDot={false}
    />
    <SparklineChart
      id="sparkline-chart-sizes-medium"
      color="teal"
      data={[42, 48, 52, 58, 62, 68, 72, 75, 78, 82, 85, 88]}
      height={48}
    />
    <SparklineChart
      id="sparkline-chart-sizes-tall"
      color="teal"
      data={[42, 48, 52, 58, 62, 68, 72, 75, 78, 82, 85, 88]}
      height={80}
      strokeWidth={3}
    />
  </>
));

export const Options = group(2, (): ReactElement => (
  <>
    <SparklineChart
      id="sparkline-chart-options-no-area"
      color="coral"
      data={[42, 48, 52, 58, 62, 68, 72, 75, 78, 82, 85, 88]}
      height={48}
      showArea={false}
    />
    <SparklineChart
      id="sparkline-chart-options-no-dot"
      color="violet"
      data={[85, 82, 78, 80, 75, 72, 68, 70, 62, 58, 55, 52]}
      height={48}
      showEndDot={false}
    />
    <SparklineChart
      id="sparkline-chart-options-linear-curve"
      color="gold"
      curve="linear"
      data={[55, 72, 48, 78, 52, 68, 45, 75, 58, 82, 50, 70]}
      height={48}
    />
    <SparklineChart
      id="sparkline-chart-options-thick"
      color="teal"
      data={[82, 85, 82, 84, 85, 82, 85, 84, 82, 85, 84, 85]}
      height={48}
      strokeWidth={3}
    />
  </>
));
