import type { ReactElement } from "react";
import { DisplayHeading } from "../../src/atoms/display-heading.tsx";
import { group } from "../support.tsx";

export default {
  title: "Atoms/Display Heading",
  component: DisplayHeading,
  parameters: {
    docs: {
      description: {
        component: "Bold uppercase heading in Clash Display font. Signature typographic element.",
      },
    },
  },
};

export const Sizes = group(0, (): ReactElement => (
  <>
    <DisplayHeading id="display-heading-sizes-xl" size="xl">
      IS YOUR WEBSITE READY FOR AI AGENTS?
    </DisplayHeading>
    <DisplayHeading id="display-heading-sizes-lg" level="h2" size="lg">
      SCAN RESULTS
    </DisplayHeading>
    <DisplayHeading id="display-heading-sizes-md" level="h3" size="md">
      RANKINGS
    </DisplayHeading>
    <DisplayHeading id="display-heading-sizes-sm" level="h4" size="sm">
      CATEGORY BREAKDOWN
    </DisplayHeading>
    <DisplayHeading id="display-heading-sizes-xs" level="h4" size="xs">
      AI TRAINING EXPOSURE
    </DisplayHeading>
  </>
));
