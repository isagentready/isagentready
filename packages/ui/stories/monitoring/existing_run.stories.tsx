import type { ReactElement } from "react";
import { MonitoringExistingRun } from "../../src/monitoring/monitoring-existing-run.tsx";
import { group } from "../support.tsx";

export default {
  title: "Monitoring/Existing Run",
  component: MonitoringExistingRun,
  parameters: {
    docs: {
      description: {
        component: "Stable monitoring result states with deterministic UTC timestamps.",
      },
    },
  },
};

const lastCheckedAt = new Date("2026-08-30T09:00:00Z");
const nextCheckAt = new Date("2026-09-01T09:00:00Z");

export const Healthy = group(0, (): ReactElement => (
  <MonitoringExistingRun
    locale="en"
    state="healthy"
    lastCheckedAt={lastCheckedAt}
    nextCheckAt={nextCheckAt}
  />
));

export const NeedsAttention = group(1, (): ReactElement => (
  <MonitoringExistingRun
    locale="nl"
    state="regression"
    lastCheckedAt={lastCheckedAt}
    nextCheckAt={nextCheckAt}
  />
));
