import type { ReactElement } from "react";
import { StageStrip } from "../../src/features/stage-strip.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Stage Strip",
  component: StageStrip,
  parameters: {
    docs: {
      description: {
        component:
          "Find, Read and Act pass counts in three cells. It replaces other summary counts on a default view. Skipped checkpoints do not count.",
      },
    },
  },
};

export const Mixed = group(0, (): ReactElement => (
  <>
    <Template className="max-w-md">
      <StageStrip
        id="stage-strip-single-mixed"
        checkpoints={[
          { stage: "find", status: "pass" },
          { stage: "find", status: "pass" },
          { stage: "read", status: "pass" },
          { stage: "read", status: "fail" },
          { stage: "act", status: "fail" },
          { stage: "act", status: "partial" },
          { stage: "act", status: "skip" },
        ]}
      />
    </Template>
  </>
));

export const NotAssessed = group(1, (): ReactElement => (
  <>
    <Template className="max-w-md">
      <StageStrip
        id="stage-strip-single-not-assessed"
        checkpoints={[{ stage: "find", status: "pass" }]}
      />
    </Template>
  </>
));

export const Inline = group(2, (): ReactElement => (
  <>
    <Template className="max-w-md">
      <StageStrip
        id="stage-strip-single-inline"
        checkpoints={[
          { stage: "find", status: "pass" },
          { stage: "read", status: "partial" },
          { stage: "act", status: "fail" },
        ]}
        variant="inline"
      />
    </Template>
  </>
));
