import type { ReactElement } from "react";
import { JourneyStrip } from "../../src/features/journey-strip.tsx";
import { blockedJourney, gradeCJourney, scoredJourney } from "./fixtures.ts";

export default {
  title: "Next/Journey Strip",
  component: JourneyStrip,
  parameters: {
    docs: {
      description: {
        component:
          "The steps of an agent from the access gate to the last step. The steps stack on a phone and form one row from the small breakpoint.",
      },
    },
  },
};

export const Scored = {
  render: (): ReactElement => <JourneyStrip label="Agent journey" steps={scoredJourney} />,
};

export const GradeC = {
  render: (): ReactElement => <JourneyStrip label="Agent journey" steps={gradeCJourney} />,
};

export const NotMeasurable = {
  render: (): ReactElement => <JourneyStrip label="Agent journey" steps={blockedJourney} />,
};

export const Phone = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: (): ReactElement => (
    <div className="w-[358px]">
      <JourneyStrip label="Agent journey" steps={scoredJourney} />
    </div>
  ),
};
