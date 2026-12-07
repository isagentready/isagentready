import { useState, type ReactElement } from "react";
import { ProfileFilter } from "../../src/features/profile-filter.tsx";
import { profileOptions } from "./fixtures.ts";

export default {
  title: "Next/Profile Filter",
  component: ProfileFilter,
  parameters: {
    docs: {
      description: {
        component:
          "Toggle buttons that filter a result by profile. A profile without a score is disabled.",
      },
    },
  },
};

const Interactive = ({ initial }: { readonly initial: string | null }): ReactElement => {
  const [active, setActive] = useState<string | null>(initial);
  return (
    <ProfileFilter
      id="profiles-story"
      label="Filter the detailed results by profile"
      profiles={profileOptions}
      active={active}
      onSelect={setActive}
    />
  );
};

export const NoFilter = { render: (): ReactElement => <Interactive initial={null} /> };

export const Filtered = {
  render: (): ReactElement => <Interactive initial="browser_agent_usability" />,
};
