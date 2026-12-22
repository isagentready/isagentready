/** The label that tells a page scan from a site scan. */
import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { cx } from "../cx.ts";

export const PageKind = ({
  className,
}: {
  readonly className?: string | undefined;
}): ReactElement => (
  <span
    data-scan-kind="page"
    className={cx(
      "inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--field-border)] bg-base-200 px-[11px] py-[5px] text-[13px] font-semibold leading-4 text-base-content",
      className,
    )}
  >
    <span className="ph-file-text-bold size-3.5 shrink-0" aria-hidden="true" />
    {m.web_page_scan_12181581()}
  </span>
);
