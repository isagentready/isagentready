import type { ReactElement } from "react";
import { TrainingExposurePanel } from "../../src/features/training-exposure-panel.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Training Exposure Panel",
  component: TrainingExposurePanel,
  parameters: {
    docs: {
      description: {
        component:
          "Informational panel showing AI training exposure checks. Non-scored section displayed below the main category results.",
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <TrainingExposurePanel
        id="training-exposure-panel-single-default"
        checks={[
          {
            details: "Domain appears in Common Crawl dataset (CC-MAIN-2025-05)",
            id: "te.1",
            name: "Common Crawl presence",
            status: "found",
          },
          {
            details: "GPTBot blocked, but ClaudeBot and PerplexityBot not addressed",
            id: "te.2",
            name: "Training crawler blocking",
            status: "partial",
          },
          {
            details: "No ai.txt found at /ai.txt",
            id: "te.3",
            name: "ai.txt",
            status: "not_found",
          },
          {
            details: "No TDM reservation protocol headers or well-known file detected",
            id: "te.4",
            name: "TDMRep protocol",
            status: "not_found",
          },
        ]}
        summary="2 of 4 AI training checks have protections in place."
      />
    </Template>
  </>
));

export const AllProtected = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <TrainingExposurePanel
        id="training-exposure-panel-single-all-protected"
        checks={[
          {
            details: "Domain appears in Common Crawl dataset",
            id: "te.1",
            name: "Common Crawl presence",
            status: "found",
          },
          {
            details: "All major AI training crawlers are blocked via robots.txt",
            id: "te.2",
            name: "Training crawler blocking",
            status: "found",
          },
          {
            details: "ai.txt found with training opt-out directives",
            id: "te.3",
            name: "ai.txt",
            status: "found",
          },
        ]}
        summary="All AI training exposure checks have protections in place."
      />
    </Template>
  </>
));

export const NoSummary = group(2, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <TrainingExposurePanel
        id="training-exposure-panel-single-no-summary"
        checks={[
          {
            details: "Domain not found in Common Crawl dataset",
            id: "te.1",
            name: "Common Crawl presence",
            status: "not_found",
          },
          { details: "No ai.txt found", id: "te.2", name: "ai.txt", status: "not_found" },
        ]}
      />
    </Template>
  </>
));
