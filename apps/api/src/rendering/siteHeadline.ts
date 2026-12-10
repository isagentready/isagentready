/**
 * The headline of a report older than contract 4.0 on a site, as the scan
 * page of that site shows it. The OG card and the PDF report use it.
 */
import type { CategoryHeadline } from "@isagentready/rendering/report-model";
import type { ReportSite } from "@isagentready/rendering/report-v4-model";
import type { RenderTexts } from "@isagentready/rendering/texts";
import type { ReportV3 } from "@isagentready/report/schema";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { siteHeadline } from "@isagentready/scan-page/build";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";

/**
 * `null` on IsAgentReady: the headline is the score of the site. On WebMCP
 * Audit, the headline of the scan page and the protocol category that the
 * score measures.
 */
export const v3CategoryHeadline = (
  scan: StoredScan,
  report: ReportV3,
  site: ReportSite,
  texts: RenderTexts,
): CategoryHeadline | null => {
  if (site === "isagentready") {
    return null;
  }
  const protocols = Arr.findFirst(
    report.categories,
    (category) => category.id === "agent_protocols",
  );
  return {
    ...siteHeadline(site, scan, report),
    category: Option.getOrElse(
      Option.flatMapNullishOr(protocols, (category) => category.label),
      () => texts.categoryShort.agent_protocols,
    ),
  };
};
