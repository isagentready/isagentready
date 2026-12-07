import type { ReactElement } from "react";
import { ScanProgress } from "../../src/atoms/scan-progress.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Atoms/Scan Progress",
  component: ScanProgress,
  parameters: {
    docs: {
      description: {
        component:
          "Vertical or horizontal step indicator for scan progress. Each step shows status with matching icon, color, and connecting lines.",
      },
    },
  },
};

export const AllPending = group(0, (): ReactElement => (
  <>
    <Template className="max-w-lg p-6">
      <ScanProgress
        id="scan-progress-single-all-pending"
        steps={[
          { label: "AI Content Discovery", status: "pending" },
          { label: "Structured Data", status: "pending" },
          { label: "Content & Semantics", status: "pending" },
          { label: "Agent Protocols", status: "pending" },
          { label: "Security & Trust", status: "pending" },
        ]}
      />
    </Template>
  </>
));

export const InProgress = group(1, (): ReactElement => (
  <>
    <Template className="max-w-lg p-6">
      <ScanProgress
        id="scan-progress-single-in-progress"
        steps={[
          { detail: "7/7 checks passed", label: "AI Content Discovery", status: "done" },
          { detail: "5/7 checks passed", label: "Structured Data", status: "done" },
          { detail: "Scanning...", label: "Content & Semantics", status: "active" },
          { label: "Agent Protocols", status: "pending" },
          { label: "Security & Trust", status: "pending" },
        ]}
      />
    </Template>
  </>
));

export const Complete = group(2, (): ReactElement => (
  <>
    <Template className="max-w-lg p-6">
      <ScanProgress
        id="scan-progress-single-complete"
        steps={[
          { detail: "7/7 checks passed", label: "AI Content Discovery", status: "done" },
          { detail: "5/7 checks passed", label: "Structured Data", status: "done" },
          { detail: "4/5 checks passed", label: "Content & Semantics", status: "done" },
          { detail: "3/6 checks passed", label: "Agent Protocols", status: "done" },
          { detail: "6/6 checks passed", label: "Security & Trust", status: "done" },
        ]}
      />
    </Template>
  </>
));

export const WithError = group(3, (): ReactElement => (
  <>
    <Template className="max-w-lg p-6">
      <ScanProgress
        id="scan-progress-single-with-error"
        steps={[
          { detail: "7/7 checks passed", label: "AI Content Discovery", status: "done" },
          { detail: "5/7 checks passed", label: "Structured Data", status: "done" },
          { detail: "4/5 checks passed", label: "Content & Semantics", status: "done" },
          { detail: "Connection timeout", label: "Agent Protocols", status: "error" },
          { label: "Security & Trust", status: "pending" },
        ]}
      />
    </Template>
  </>
));

export const Horizontal = group(4, (): ReactElement => (
  <>
    <Template className="max-w-lg p-6">
      <ScanProgress
        id="scan-progress-single-horizontal"
        orientation="horizontal"
        steps={[
          { detail: "7/7", label: "Discovery", status: "done" },
          { detail: "5/7", label: "Structured", status: "done" },
          { detail: "...", label: "Semantics", status: "active" },
          { label: "Protocols", status: "pending" },
          { label: "Security", status: "pending" },
        ]}
      />
    </Template>
  </>
));

export const WithIcons = group(5, (): ReactElement => (
  <>
    <Template className="max-w-lg p-6">
      <ScanProgress
        id="scan-progress-single-with-icons"
        steps={[
          {
            detail: "7/7 checks passed",
            icon: "ph-magnifying-glass-bold",
            label: "AI Content Discovery",
            status: "done",
          },
          {
            detail: "5/7 checks passed",
            icon: "ph-code-bold",
            label: "Structured Data",
            status: "done",
          },
          {
            detail: "Scanning...",
            icon: "ph-text-aa-bold",
            label: "Content & Semantics",
            status: "active",
          },
          { icon: "ph-plugs-connected-bold", label: "Agent Protocols", status: "pending" },
          { icon: "ph-shield-check-bold", label: "Security & Trust", status: "pending" },
        ]}
      />
    </Template>
  </>
));
