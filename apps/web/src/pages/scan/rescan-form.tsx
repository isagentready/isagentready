/** The form that scans the site or the page of a report again. It posts without JavaScript. */
import type { ReactElement, ReactNode } from "react";

/** What a rescan posts, and to which path. */
export type RescanTarget = {
  readonly action: string;
  /** The domain of a site scan, or the exact URL of a page scan. */
  readonly url: string;
  /** The form scans one page, not the site. */
  readonly page?: true;
};

export const RescanForm = ({
  target,
  className,
  children,
}: {
  readonly target: RescanTarget;
  readonly className?: string | undefined;
  /** The submit button. */
  readonly children: ReactNode;
}): ReactElement => (
  <form action={target.action} method="post" data-rescan-form="" className={className}>
    <input type="hidden" name="scan[url]" value={target.url} />
    <input type="hidden" name="rescan" value="1" />
    {target.page === true && <input type="hidden" name="scan[target]" value="page" />}
    {children}
  </form>
);
