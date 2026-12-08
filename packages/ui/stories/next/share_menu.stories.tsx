import type { ReactElement } from "react";
import { ShareMenu } from "../../src/features/share-buttons.tsx";

export default {
  title: "Next/Share Menu",
  component: ShareMenu,
  parameters: {
    docs: {
      description: {
        component:
          "One share button that opens LinkedIn, X and the copy button. On a phone the button shows only the icon.",
      },
    },
  },
};

export const Closed = {
  render: (): ReactElement => (
    <div className="flex justify-end p-4">
      <ShareMenu
        label="Share"
        url="https://isagentready.com/en/scan/example.com"
        title="example.com · 72/100 · B"
      />
    </div>
  ),
};
