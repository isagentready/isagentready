/** The forms that start a scan with a button of the scan page. They post without JavaScript. */
import type { ReactElement, ReactNode } from "react";

/** What a form posts, and to which path. */
export type RescanTarget = {
  readonly action: string;
  /** The domain of a site scan, or the exact URL of a page scan. */
  readonly url: string;
  /** The form scans one page, not the site. */
  readonly page?: true;
};

type ScanButtonFormProps = {
  readonly target: RescanTarget;
  readonly className?: string | undefined;
  /** The submit button. */
  readonly children: ReactNode;
};

const TargetFields = ({ target }: { readonly target: RescanTarget }): ReactElement => (
  <>
    <input type="hidden" name="scan[url]" value={target.url} />
    {target.page === true && <input type="hidden" name="scan[target]" value="page" />}
  </>
);

/** Scans the target of the report again. A refusal shows as a notice on the report. */
export const RescanForm = ({ target, className, children }: ScanButtonFormProps): ReactElement => (
  <form action={target.action} method="post" data-rescan-form="" className={className}>
    <TargetFields target={target} />
    <input type="hidden" name="rescan" value="1" />
    {children}
  </form>
);

/** Scans a target that is not the target of the report. A refusal shows in the scan form. */
export const StartScanForm = ({
  target,
  className,
  children,
}: ScanButtonFormProps): ReactElement => (
  <form action={target.action} method="post" data-start-scan-form="" className={className}>
    <TargetFields target={target} />
    {children}
  </form>
);
