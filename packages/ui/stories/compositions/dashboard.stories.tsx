import type { ReactElement } from "react";
import { Badge } from "../../src/atoms/badge.tsx";
import { Card } from "../../src/cards/card.tsx";
import { NavCard } from "../../src/cards/nav-card.tsx";
import { StatCard } from "../../src/cards/stat-card.tsx";
import {
  BarChart,
  DonutChart,
  legacyScale,
  LineChart,
  RadarChart,
  ScoreGauge,
  SegmentedBar,
  SegmentedGauge,
  SparklineChart,
  withBands,
} from "../../src/charts/charts.tsx";
import { legacyScoreBands } from "../../src/lib/helpers.tsx";
import { group } from "../support.tsx";

export default {
  title: "Compositions/Dashboard",
  parameters: {
    phoenix: { example: true },
    docs: {
      description: {
        component:
          "Full dashboard bento grid layout combining all chart-in-card patterns. Shows how score cards, trend cards, and analysis cards compose into a cohesive scan result overview.",
      },
    },
  },
};

const segments = [
  { label: "AI Discovery", value: 85, max: 100, weight: 30, color: "discovery" },
  { label: "Structured Data", value: 72, max: 100, weight: 25, color: "search" },
  { label: "Semantics", value: 60, max: 100, weight: 15, color: "semantics" },
  { label: "Protocols", value: 45, max: 100, weight: 15, color: "protocols" },
  { label: "Security", value: 90, max: 100, weight: 15, color: "security" },
];

const radarData = [
  { axis: "AI Discovery", value: 85, weight: 30, color: "discovery" },
  { axis: "Structured Data", value: 72, weight: 25, color: "search" },
  { axis: "Semantics", value: 60, weight: 15, color: "semantics" },
  { axis: "Agent Protocols", value: 45, weight: 15, color: "protocols" },
  { axis: "Security", value: 90, weight: 15, color: "security" },
];

const scoreTrend = [52, 58, 55, 62, 68, 72, 75, 78, 82, 85, 88, 78];
const sitesTrend = [800, 850, 890, 920, 980, 1020, 1080, 1120, 1150, 1200, 1230, 1247];

const historySeries = [
  {
    key: "overall",
    label: "Overall",
    color: "teal",
    data: [
      { x: 1, y: 52 },
      { x: 2, y: 58 },
      { x: 3, y: 62 },
      { x: 4, y: 68 },
      { x: 5, y: 72 },
      { x: 6, y: 75 },
      { x: 7, y: 78 },
    ],
  },
];

const readinessDonut = [
  { label: "Green (70-100)", value: 18, color: "teal" },
  { label: "Orange (40-69)", value: 47, color: "gold" },
  { label: "Red (0-39)", value: 35, color: "coral" },
];

const checkpointBar = [
  { label: "Pass", value: 28, color: "teal" },
  { label: "Partial", value: 6, color: "gold" },
  { label: "Fail", value: 4, color: "coral" },
];

const categoryBars = [
  { label: "Discovery", value: 85 },
  { label: "Structured", value: 72 },
  { label: "Semantics", value: 60 },
  { label: "Protocols", value: 45 },
  { label: "Security", value: 90, active: true },
];

const categoryGauges = [
  {
    variant: "violet",
    icon: "ph-robot-bold",
    title: "AI DISCOVERY",
    id: "dash-cat-disc",
    value: 85,
  },
  {
    variant: "cyan",
    icon: "ph-code-bold",
    title: "STRUCTURED DATA",
    id: "dash-cat-struct",
    value: 72,
  },
  { variant: "teal", icon: "ph-text-aa-bold", title: "SEMANTICS", id: "dash-cat-sem", value: 60 },
  {
    variant: "gold",
    icon: "ph-plugs-connected-bold",
    title: "PROTOCOLS",
    id: "dash-cat-proto",
    value: 45,
  },
  {
    variant: "coral",
    icon: "ph-shield-check-bold",
    title: "SECURITY",
    id: "dash-cat-sec",
    value: 90,
  },
] as const;

const Sparkline = ({
  id,
  data,
  color,
}: {
  readonly id: string;
  readonly data: ReadonlyArray<number>;
  readonly color: string;
}): ReactElement => (
  <div className="-mx-6 -mb-6 mt-2">
    <SparklineChart id={id} data={data} color={color} height={48} />
  </div>
);

const KpiRow = (): ReactElement => (
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
    <StatCard
      label="OVERALL SCORE"
      value="78"
      animateTo={78}
      change="+12%"
      changeType="positive"
      icon="ph-gauge-bold"
      variant="default"
    >
      <Sparkline id="dash-spark-score" data={scoreTrend} color="teal" />
    </StatCard>
    <StatCard
      label="WEBSITES TRACKED"
      value="1,247"
      animateTo={1247}
      animateFormat="comma"
      change="+23"
      changeType="positive"
      icon="ph-globe-bold"
      variant="default"
    >
      <Sparkline id="dash-spark-sites" data={sitesTrend} color="violet" />
    </StatCard>
    <StatCard
      label="CHECKS PASSED"
      value="31/38"
      animateTo={31}
      animateSuffix="/38"
      change="+3"
      changeType="positive"
      icon="ph-check-circle-bold"
      variant="default"
    >
      <Sparkline
        id="dash-spark-checks"
        data={[24, 25, 26, 26, 28, 28, 29, 30, 30, 31, 31, 31]}
        color="gold"
      />
    </StatCard>
    <StatCard
      label="AGENT PROTOCOLS"
      value="45"
      animateTo={45}
      change="+28%"
      changeType="positive"
      icon="ph-plugs-connected-bold"
      variant="default"
    >
      <Sparkline
        id="dash-spark-protocols"
        data={[10, 15, 18, 22, 28, 35, 40, 42, 44, 45, 45, 45]}
        color="coral"
      />
    </StatCard>
  </div>
);

const AnalysisRow = (): ReactElement => (
  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
    <Card
      variant="default"
      size="lg"
      icon="ph-gauge-bold"
      title={<>OVERALL SCORE</>}
      actions={<Badge variant="green">READY</Badge>}
    >
      <div className="flex justify-center">
        <SegmentedGauge
          scale={legacyScale}
          id="dash-gauge"
          segments={segments}
          size="lg"
          label="bol.com"
          showGrade
        />
      </div>
    </Card>
    <Card variant="default" size="md" icon="ph-radar-bold" title={<>CATEGORY FINGERPRINT</>}>
      <RadarChart
        id="dash-radar"
        ariaLabel="Category readiness comparison"
        data={withBands(radarData, legacyScoreBands)}
        color="teal"
        height={280}
        showValues
      />
    </Card>
    <Card
      variant="default"
      icon="ph-chart-donut-bold"
      title={<>READINESS DISTRIBUTION</>}
      actions={<Badge variant="outline">top 100 NL</Badge>}
    >
      <DonutChart
        id="dash-donut"
        segments={readinessDonut}
        height={240}
        totalLabel="Sites"
        showTotal
      />
    </Card>
  </div>
);

const TrendRow = (): ReactElement => (
  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
    <Card
      variant="default"
      icon="ph-chart-line-bold"
      title={<>SCORE HISTORY</>}
      actions={<Badge variant="outline">last 7 scans</Badge>}
      footer={<span className="text-sm opacity-60">Overall score improving steadily</span>}
    >
      <LineChart id="dash-line" series={historySeries} height={220} showArea showCrosshair />
    </Card>
    <Card
      variant="default"
      icon="ph-chart-bar-bold"
      title={<>CATEGORY SCORES</>}
      actions={<Badge variant="outline">bol.com</Badge>}
      footer={<span className="text-sm opacity-60">5 categories, weighted average: 78</span>}
    >
      <BarChart id="dash-bars" data={categoryBars} color="teal" height={220} showValues />
    </Card>
  </div>
);

export const Dashboard = group(0, (): ReactElement => (
  <div className="space-y-6">
    <KpiRow />
    <AnalysisRow />
    <Card variant="default" size="sm" title={<>CHECKPOINT RESULTS</>}>
      <SegmentedBar id="dash-segbar" segments={checkpointBar} height={28} showLabels showValues />
    </Card>
    <TrendRow />
    <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
      {categoryGauges.map((gauge) => (
        <Card
          key={gauge.id}
          variant={gauge.variant}
          size="sm"
          icon={gauge.icon}
          title={<>{gauge.title}</>}
        >
          <div className="flex justify-center py-2">
            <ScoreGauge
              scale={legacyScale}
              id={gauge.id}
              value={gauge.value}
              size="md"
              color="auto"
              showGrade
            />
          </div>
        </Card>
      ))}
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
      <NavCard
        label="Detailed Report"
        heading="VIEW FULL ANALYSIS"
        variant="coral"
        href="/scans/123"
      >
        See all checkpoints and improvement recommendations.
      </NavCard>
      <NavCard label="Public Ranking" heading="COMPARE WITH OTHERS" variant="teal" href="/rankings">
        See how this site ranks against 1,247 scanned websites.
      </NavCard>
      <NavCard label="Download" heading="GET PDF REPORT" variant="violet" href="/scans/123/pdf">
        Share results with your team in a professional report.
      </NavCard>
    </div>
  </div>
));
