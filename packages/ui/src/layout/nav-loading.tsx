import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";

/**
 * The loading sign of a navigation: a line on the lower edge of the navigation island, and a text
 * for screen readers. The live region is always in the page, because a screen reader reports only
 * a change of a region that it knows. `AppNav` places the sign in the island.
 */
export const NavLoading = ({ shown }: { readonly shown: boolean }): ReactElement => (
  <>
    <span className="nav-loading" data-shown={shown ? "" : undefined} aria-hidden="true" />
    <span role="status" aria-live="polite" className="sr-only" data-nav-loading-status="">
      {shown ? m.default_loading_5ad37485() : null}
    </span>
  </>
);
