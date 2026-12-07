import type { ReactElement } from "react";
import { FactList } from "../../src/features/fact-list.tsx";
import { gateFacts } from "./fixtures.ts";

export default {
  title: "Next/Fact List",
  component: FactList,
  parameters: {
    docs: {
      description: {
        component: "A short list of facts with a check or a cross and the state as text.",
      },
    },
  },
};

export const AccessGate = {
  render: (): ReactElement => (
    <div className="max-w-md">
      <FactList facts={gateFacts} />
    </div>
  ),
};
