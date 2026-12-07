import type { ReactElement } from "react";
import { EmptyState } from "../../src/features/empty-state.tsx";
import { Button } from "../../src/core/button.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Empty State",
  component: EmptyState,
  parameters: {
    docs: {
      description: {
        component:
          "Centered placeholder with icon, title, description, and optional CTA. Used for empty lists, no results, and first-time states.",
      },
    },
  },
};

export const NoScans = group(0, (): ReactElement => (
  <>
    <Template className="max-w-lg">
      <EmptyState
        id="empty-state-single-no-scans"
        description="Scan your first website to see results here."
        icon="ph-magnifying-glass"
        title="NO SCANS YET"
      >
        <Button variant="cta" href="/scan">
          Scan Now
        </Button>
      </EmptyState>
    </Template>
  </>
));

export const SearchEmpty = group(1, (): ReactElement => (
  <>
    <Template className="max-w-lg">
      <EmptyState
        id="empty-state-single-search-empty"
        description="Try a different search term or adjust your filters."
        icon="ph-magnifying-glass"
        title="NO RESULTS FOUND"
      />
    </Template>
  </>
));

export const ErrorState = group(2, (): ReactElement => (
  <>
    <Template className="max-w-lg">
      <EmptyState
        id="empty-state-single-error-state"
        description="We couldn't load the data. Please try again."
        icon="ph-warning-circle"
        title="SOMETHING WENT WRONG"
      >
        <Button variant="secondary" icon="ph-arrows-clockwise">
          Retry
        </Button>
      </EmptyState>
    </Template>
  </>
));

export const Minimal = group(3, (): ReactElement => (
  <>
    <Template className="max-w-lg">
      <EmptyState
        id="empty-state-single-minimal"
        description="Check back later for updated results."
        title="NO DATA AVAILABLE"
      />
    </Template>
  </>
));
