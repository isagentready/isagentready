/** The view of the scan route: the page of a site scan, or the page of a page scan. */
import type { EnteredPage } from "@isagentready/scan-page/model";
import type { ReactElement } from "react";
import { PageScanPageView } from "./page-scan/page-scan-view.tsx";
import type { ScanPageSite } from "./paths.ts";
import type { ScanRouteData } from "./route-data.ts";
import { ScanPageView } from "./scan-page.tsx";

export const ScanRouteView = ({
  data,
  locale,
  site,
  repeated,
  entered,
}: {
  readonly data: ScanRouteData;
  readonly locale: string;
  readonly site: ScanPageSite;
  /** The URL says that a start of this page scan gave a recent result. */
  readonly repeated: boolean;
  /** The page of `?page=` on the page of a site scan. */
  readonly entered: EnteredPage | null;
}): ReactElement =>
  // A refused rescan of a page shows the form with its error in place of the result.
  data.pageScan === null || data.post?.kind === "form" ? (
    <ScanPageView
      model={data.model}
      locale={locale}
      site={site}
      post={data.post}
      failure={data.failure}
      entered={entered}
    />
  ) : (
    <PageScanPageView page={data.pageScan} locale={locale} post={data.post} repeated={repeated} />
  );
