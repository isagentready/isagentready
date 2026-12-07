import type { ReactElement } from "react";
import { ResultDisclosure } from "../../src/features/result-disclosure.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Result Disclosure",
  component: ResultDisclosure,
  parameters: {
    docs: {
      description: {
        component:
          "Native disclosure card for an optional follow-up on a scan result, such as a report request or a README badge.",
      },
    },
  },
};

export const ReadmeBadge = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <ResultDisclosure
        id="result-disclosure-single-readme-badge"
        icon="ph-seal-check-bold"
        subtitle="Show the latest ranked grade and link readers to this report"
        title="Add this badge to your README"
      >
        <p className="text-sm opacity-70">Copy the Markdown snippet into your README.</p>
      </ResultDisclosure>
    </Template>
  </>
));

export const Open = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <ResultDisclosure
        id="result-disclosure-single-open"
        icon="ph-file-pdf-bold"
        open
        subtitle="Optional follow-up with a personalized PDF report"
        title="Request a detailed report"
      >
        <p className="text-sm opacity-70">Form content.</p>
      </ResultDisclosure>
    </Template>
  </>
));
