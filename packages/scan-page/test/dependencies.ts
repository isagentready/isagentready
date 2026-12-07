/** The report builder of the tests, with the catalogs of `packages/i18n`. */
import { catalogLookup } from "@isagentready/i18n/catalog-lookup";
import { makeReportBuilder, type ReportTexts } from "@isagentready/report/build";
import { makeCheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import type { ScanPageDependencies } from "../src/build.ts";

const texts: ReportTexts = { lookup: catalogLookup };
const catalog = makeCheckpointCatalog({ host: "isagentready.com" });

export const dependencies: ScanPageDependencies = {
  builder: makeReportBuilder({ texts, catalog }),
  catalog,
  texts,
};
