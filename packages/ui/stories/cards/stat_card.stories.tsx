import type { ReactElement } from "react";
import { StatCard } from "../../src/cards/stat-card.tsx";
import { group } from "../support.tsx";

export default {
  title: "Cards/Stat Card",
  component: StatCard,
  parameters: {
    docs: {
      description: {
        component:
          "Metric/KPI card with label, large value, and optional change indicator. Dashboard bento grid element.",
      },
    },
  },
};

export const Basic = group(0, (): ReactElement => (
  <>
    <StatCard id="stat-card-single-basic" label="OVERALL SCORE" value="78" />
  </>
));

export const WithChange = group(1, (): ReactElement => (
  <>
    <StatCard
      id="stat-card-with-change-positive"
      change="+23"
      changeType="positive"
      label="WEBSITES SCANNED"
      value="1,247"
    />
    <StatCard
      id="stat-card-with-change-negative"
      change="-8%"
      changeType="negative"
      label="SECURITY SCORE"
      value="34"
    />
    <StatCard
      id="stat-card-with-change-neutral"
      change="0.0%"
      changeType="neutral"
      label="AVG. READINESS"
      value="62"
    />
  </>
));

export const Animated = group(2, (): ReactElement => (
  <>
    <StatCard
      id="stat-card-animated-simple-count"
      animateTo={78}
      change="+12%"
      icon="ph-robot-bold"
      label="OVERALL SCORE"
      value="78"
      variant="muted"
    />
    <StatCard
      id="stat-card-animated-comma-count"
      animateFormat="comma"
      animateTo={1247}
      change="+23"
      changeType="positive"
      icon="ph-globe-bold"
      label="WEBSITES SCANNED"
      value="1,247"
    />
    <StatCard
      id="stat-card-animated-with-suffix"
      animateSuffix="/38"
      animateTo={31}
      label="CHECKS PASSED"
      value="31/38"
      variant="teal"
    />
    <StatCard
      id="stat-card-animated-slow-count"
      animateDuration={1500}
      animateTo={156}
      change="+12%"
      icon="ph-chart-line-up-bold"
      label="SCANS THIS WEEK"
      value="156"
      variant="gold"
    />
  </>
));

export const WithIcon = group(3, (): ReactElement => (
  <>
    <StatCard
      id="stat-card-with-icon-icon-chart"
      change="+12%"
      icon="ph-chart-line-up-bold"
      label="SCANS THIS WEEK"
      value="156"
    />
    <StatCard
      id="stat-card-with-icon-icon-globe"
      change="+23"
      icon="ph-globe-bold"
      label="WEBSITES TRACKED"
      value="1,247"
    />
  </>
));

export const WithSecondary = group(4, (): ReactElement => (
  <>
    <StatCard
      id="stat-card-single-with-secondary"
      change="+12%"
      label="OVERALL SCORE"
      secondaryLabel="CHECKS PASSED"
      secondaryText="Improvement vs. last scan"
      secondaryValue="31/38"
      value="78/100"
    />
  </>
));

export const ColorVariants = group(5, (): ReactElement => (
  <>
    <StatCard
      id="stat-card-color-variants-default-stat"
      change="+5%"
      label="DISCOVERY"
      value="85"
      variant="default"
    />
    <StatCard
      id="stat-card-color-variants-dark-stat"
      change="+12%"
      label="OVERALL SCORE"
      value="78/100"
      variant="muted"
    />
    <StatCard
      id="stat-card-color-variants-coral-stat"
      change="-8%"
      changeType="negative"
      label="SECURITY"
      value="23"
      variant="coral"
    />
    <StatCard
      id="stat-card-color-variants-teal-stat"
      change="+15%"
      label="AGENT PROTOCOLS"
      value="92"
      variant="teal"
    />
    <StatCard
      id="stat-card-color-variants-gold-stat"
      change="+3%"
      label="STRUCTURED DATA"
      value="67"
      variant="gold"
    />
    <StatCard
      id="stat-card-color-variants-violet-stat"
      change="+9%"
      label="SEMANTICS"
      value="71"
      variant="violet"
    />
  </>
));

export const ScanScore = group(6, (): ReactElement => (
  <>
    <StatCard
      id="stat-card-single-scan-score"
      animateTo={78}
      change="+12%"
      icon="ph-robot-bold"
      label="AI READINESS SCORE"
      secondaryLabel="CHECKS PASSED"
      secondaryText="Last scanned 2 hours ago"
      secondaryValue="31/38"
      value="78"
      variant="muted"
    />
  </>
));
