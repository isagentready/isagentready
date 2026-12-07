import type { ReactElement } from "react";
import { SectionHeading } from "../../src/features/section-heading.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Section Heading",
  component: SectionHeading,
  parameters: {
    docs: {
      description: {
        component: "Centered section heading with display title and optional subtitle paragraph.",
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Template className="max-w-4xl mx-auto p-8">
      <SectionHeading
        subtitle={
          <>
            Five categories covering everything an AI agent needs to find, understand, and interact
            with your website. Each weighted by real-world impact.
          </>
        }
      >
        WHAT WE CHECK
      </SectionHeading>
    </Template>
  </>
));

export const Small = group(1, (): ReactElement => (
  <>
    <Template className="max-w-4xl mx-auto p-8">
      <SectionHeading
        maxWidth="max-w-lg"
        size="sm"
        subtitle={<>Three steps to understand your website's AI readiness.</>}
      >
        HOW IT WORKS
      </SectionHeading>
    </Template>
  </>
));

export const NoSubtitle = group(2, (): ReactElement => (
  <>
    <Template className="max-w-4xl mx-auto p-8">
      <SectionHeading size="md">DETAILED RESULTS</SectionHeading>
    </Template>
  </>
));

export const Large = group(3, (): ReactElement => (
  <>
    <Template className="max-w-4xl mx-auto p-8">
      <SectionHeading
        size="lg"
        subtitle={<>Scan your website across 5 categories and get actionable recommendations.</>}
      >
        AI READINESS SCANNER
      </SectionHeading>
    </Template>
  </>
));
