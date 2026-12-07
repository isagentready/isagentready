import type { ReactElement } from "react";
import { PillNav } from "../../src/atoms/pill-nav.tsx";
import { group } from "../support.tsx";

const industries = [
  { id: "all", label: "All industries", icon: "ph-squares-four-duotone", href: "#all" },
  { id: "finance", label: "Finance", icon: "ph-bank-duotone", href: "#finance" },
  { id: "health", label: "Health", icon: "ph-heartbeat-duotone", href: "#health" },
  { id: "tech", label: "Tech", icon: "ph-cpu-duotone", href: "#tech" },
];

const sets = [
  { id: "ranked", label: "Ranked websites", icon: "ph-trophy-duotone", href: "#ranked" },
  {
    id: "not-measurable",
    label: "Not measurable",
    icon: "ph-shield-warning-duotone",
    href: "#not-measurable",
  },
  { id: "incomplete", label: "Incomplete scans", icon: "ph-hourglass-medium-duotone", href: "#i" },
  {
    id: "historical",
    label: "Earlier methodology, not ranked",
    icon: "ph-clock-counter-clockwise-duotone",
    href: "#historical",
  },
];

export default {
  title: "Atoms/Pill Nav",
  component: PillNav,
  parameters: {
    docs: {
      description: {
        component:
          'A navigation of links with one active item. `pills` is a filter with many items. `segmented` is a switch between a few views; it wraps at every width. The active item has `aria-current`, or `aria-current="true"` for the current item of a set whose link leads to another page.',
      },
    },
  },
};

export const Variants = group(0, (): ReactElement => (
  <div className="flex flex-col gap-6 max-w-md">
    <PillNav id="pill-nav-filter" label="Industries" items={industries} active="finance" />
    <PillNav
      id="pill-nav-switch"
      label="Result sets"
      variant="segmented"
      items={sets}
      active="ranked"
    />
    <PillNav
      id="pill-nav-current-set"
      label="Result sets of a filtered view"
      variant="segmented"
      items={sets}
      active="ranked"
      activeCurrent="true"
    />
  </div>
));
