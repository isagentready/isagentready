import { useState, type ReactElement } from "react";
import { SegmentedFilter } from "../../src/features/segmented-filter.tsx";

export default {
  title: "Next/Segmented Filter",
  component: SegmentedFilter,
  parameters: {
    docs: {
      description: {
        component: "Toggle buttons on one track. Each button shows how many items it selects.",
      },
    },
  },
};

const Interactive = (): ReactElement => {
  const [active, setActive] = useState<"all" | "open">("all");
  return (
    <SegmentedFilter
      label="Filter the checks by result"
      options={[
        { value: "all", label: "All", count: 24 },
        { value: "open", label: "Open", count: 7 },
      ]}
      active={active}
      onSelect={setActive}
    />
  );
};

export const AllChecks = { render: (): ReactElement => <Interactive /> };
