import type { ReactElement } from "react";
import { List } from "../../src/core/list.tsx";
import { group } from "../support.tsx";

export default {
  title: "Page/List",
  component: List,
  parameters: {
    docs: { description: { component: "Data list component for displaying key-value pairs." } },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <List
      items={[
        { title: "Domain", content: "isagentready.com" },
        { title: "Score", content: "85/100" },
        { title: "Grade", content: "A" },
      ]}
    />
  </>
));
