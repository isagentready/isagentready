import type { ReactElement } from "react";
import { LineChart } from "../../src/charts/charts.tsx";
import { group } from "../support.tsx";

/** The scores of one week, used by several variations of the Phoenix story. */
const weekScores = [
  { x: "Mon", y: 68 },
  { x: "Tue", y: 72 },
  { x: "Wed", y: 72 },
  { x: "Thu", y: 75 },
  { x: "Fri", y: 78 },
  { x: "Sat", y: 78 },
  { x: "Sun", y: 82 },
];

/** One variation of the curves group: the week scores with a curve type and a color. */
const Curve = ({
  curve,
  color,
}: {
  readonly curve: "monotone" | "linear" | "step" | "natural";
  readonly color: string;
}): ReactElement => (
  <LineChart
    id={`line-chart-curves-${curve}`}
    curve={curve}
    height={160}
    series={[{ color, data: weekScores, key: "s", label: "Score" }]}
    showArea
    xType="category"
  />
);

export default {
  title: "Charts/Line Chart",
  component: LineChart,
  parameters: {
    docs: {
      description: {
        component:
          "Line chart with area fill, multi-series support, crosshair tooltip, and animated drawing.",
      },
    },
  },
};

export const MultiSite = group(0, (): ReactElement => (
  <>
    <LineChart
      id="line-chart-multi-site-top-3-sites"
      height={260}
      series={[
        {
          color: "teal",
          data: [
            { x: "Mon", y: 78 },
            { x: "Tue", y: 80 },
            { x: "Wed", y: 82 },
            { x: "Thu", y: 82 },
            { x: "Fri", y: 85 },
            { x: "Sat", y: 85 },
            { x: "Sun", y: 88 },
          ],
          key: "bol",
          label: "bol.com",
        },
        {
          color: "violet",
          data: [
            { x: "Mon", y: 65 },
            { x: "Tue", y: 68 },
            { x: "Wed", y: 70 },
            { x: "Thu", y: 72 },
            { x: "Fri", y: 72 },
            { x: "Sat", y: 76 },
            { x: "Sun", y: 76 },
          ],
          key: "coolblue",
          label: "coolblue.nl",
        },
        {
          color: "coral",
          data: [
            { x: "Mon", y: 52 },
            { x: "Tue", y: 52 },
            { x: "Wed", y: 55 },
            { x: "Thu", y: 58 },
            { x: "Fri", y: 60 },
            { x: "Sat", y: 62 },
            { x: "Sun", y: 68 },
          ],
          key: "ing",
          label: "ing.nl",
        },
      ]}
      showArea
      xType="category"
      yFormat="number"
    />
  </>
));

export const SingleSite = group(1, (): ReactElement => (
  <>
    <LineChart
      id="line-chart-single-site-weekly-trend"
      height={200}
      series={[
        {
          color: "teal",
          data: weekScores,
          key: "score",
          label: "Overall Score",
        },
      ]}
      showArea={false}
      showDots
      xType="category"
    />
    <LineChart
      id="line-chart-single-site-progression"
      height={200}
      series={[
        {
          color: "coral",
          data: [
            { x: 0, y: 42 },
            { x: 1, y: 48 },
            { x: 2, y: 55 },
            { x: 3, y: 58 },
            { x: 4, y: 62 },
            { x: 5, y: 68 },
            { x: 6, y: 72 },
            { x: 7, y: 75 },
            { x: 8, y: 78 },
            { x: 9, y: 82 },
            { x: 10, y: 85 },
            { x: 11, y: 88 },
          ],
          key: "overall",
          label: "Overall Score",
        },
      ]}
      showArea
    />
  </>
));

export const CategoryTrends = group(2, (): ReactElement => (
  <>
    <LineChart
      id="line-chart-category-trends-categories"
      height={240}
      series={[
        {
          color: "violet",
          data: [
            { x: 0, y: 60 },
            { x: 1, y: 65 },
            { x: 2, y: 70 },
            { x: 3, y: 72 },
            { x: 4, y: 78 },
            { x: 5, y: 82 },
            { x: 6, y: 85 },
            { x: 7, y: 88 },
            { x: 8, y: 90 },
            { x: 9, y: 92 },
          ],
          key: "discovery",
          label: "AI Discovery",
        },
        {
          color: "coral",
          data: [
            { x: 0, y: 45 },
            { x: 1, y: 50 },
            { x: 2, y: 55 },
            { x: 3, y: 60 },
            { x: 4, y: 65 },
            { x: 5, y: 70 },
            { x: 6, y: 72 },
            { x: 7, y: 75 },
            { x: 8, y: 78 },
            { x: 9, y: 80 },
          ],
          key: "security",
          label: "Security & Trust",
        },
        {
          color: "gold",
          dashed: true,
          data: [
            { x: 0, y: 10 },
            { x: 1, y: 15 },
            { x: 2, y: 15 },
            { x: 3, y: 20 },
            { x: 4, y: 25 },
            { x: 5, y: 30 },
            { x: 6, y: 35 },
            { x: 7, y: 40 },
            { x: 8, y: 45 },
            { x: 9, y: 50 },
          ],
          key: "protocols",
          label: "Agent Protocols",
        },
      ]}
      showArea={false}
    />
  </>
));

export const Curves = group(3, (): ReactElement => (
  <>
    <Curve curve="monotone" color="teal" />
    <Curve curve="linear" color="coral" />
    <Curve curve="step" color="violet" />
    <Curve curve="natural" color="gold" />
  </>
));
