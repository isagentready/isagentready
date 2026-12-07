import type { ReactElement } from "react";
import { MonitoringFirstCheckPending } from "../../src/monitoring/monitoring-first-check-pending.tsx";
import { group } from "../support.tsx";

export default {
  title: "Monitoring/First Check Pending",
  component: MonitoringFirstCheckPending,
  parameters: {
    docs: {
      description: {
        component: "Activated monitoring while the first scheduled check is pending.",
      },
    },
  },
};

const nextRunAt = new Date("2026-09-01T09:00:00Z");

export const EnglishDaily = group(0, (): ReactElement => (
  <MonitoringFirstCheckPending locale="en" schedule="daily" nextRunAt={nextRunAt} />
));

export const DutchWeekly = group(1, (): ReactElement => (
  <MonitoringFirstCheckPending locale="nl" schedule="weekly" nextRunAt={nextRunAt} />
));
