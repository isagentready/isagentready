import type { ReactElement } from "react";
import { SearchInput } from "../../src/forms/search-input.tsx";
import { group } from "../support.tsx";

export default {
  title: "Forms/Search Input",
  component: SearchInput,
  parameters: {
    docs: {
      description: {
        component: "Pill-shaped search input with magnifying glass icon. Optimized for search UX.",
      },
    },
  },
};

export const Basic = group(0, (): ReactElement => (
  <>
    <SearchInput id="search-input-basic-default" placeholder="Search..." />
    <SearchInput id="search-input-basic-websites" placeholder="Search websites..." />
    <SearchInput id="search-input-basic-rankings" placeholder="Filter rankings..." />
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <SearchInput id="search-input-sizes-small" placeholder="Small search..." size="sm" />
    <SearchInput id="search-input-sizes-medium" placeholder="Medium search..." size="md" />
    <SearchInput id="search-input-sizes-large" placeholder="Large search..." size="lg" />
  </>
));
