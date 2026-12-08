import type { ReactElement } from "react";
import { CheckpointRow } from "../../src/features/checkpoint-row.tsx";
import { CheckpointFix } from "../../src/features/recommendation-card.tsx";

export default {
  title: "Next/Checkpoint Fix",
  component: CheckpointFix,
  parameters: {
    docs: {
      description: {
        component:
          "The fix of a checkpoint inside its open row, without a card and without a second title. An action row shows its gain in the success tone.",
      },
    },
  },
};

export const InOpenRow = {
  render: (): ReactElement => (
    <div className="max-w-2xl overflow-hidden rounded-[1.25rem] bg-base-200">
      <CheckpointRow
        id="checkpoint-fix-open"
        label="Server-side rendered content"
        status="fail"
        points="0/15"
        detail="Empty SPA shell detected. No server-rendered content."
        open
      >
        <CheckpointFix
          description="Render meaningful content in the initial HTML with server-side rendering or static site generation."
          why="Most AI crawlers do not run JavaScript. They read only the first HTML response."
          references={[{ title: "Checkpoint rc.server-rendered", url: "/en/methodology" }]}
        />
      </CheckpointRow>
    </div>
  ),
};

export const GainRow = {
  render: (): ReactElement => (
    <div className="max-w-2xl overflow-hidden rounded-[1.25rem] bg-base-200">
      <CheckpointRow
        id="checkpoint-fix-gain"
        label="Render the main content without JavaScript"
        status="fail"
        points="+11 pts"
        pointsTone="gain"
        meta="Readable content"
      >
        <CheckpointFix description="Render meaningful content in the initial HTML." />
      </CheckpointRow>
    </div>
  ),
};
