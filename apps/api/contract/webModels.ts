/**
 * The JSON Schema document of every internal Worker wire model that travels
 * between the API Worker and the web Worker.
 *
 * `apps/api/contract/web-models.json` holds the committed snapshot of this
 * document. `pnpm api:contract` and the contract unit tests verify that the
 * live schemas match the snapshot with no drift and no breaking change.
 */
import {
  ActionAnswer,
  ActionRequest,
  LegacyAnswer,
  LinkAnswer,
  OutcomeImportKind,
  ViewAnswer,
} from "@isagentready/monitoring-page/model";
import { BenchmarkView } from "@isagentready/rankings-page/benchmark-model";
import { CompareView } from "@isagentready/rankings-page/compare-model";
import { HomeView, RankingsView, UnrankedView } from "@isagentready/rankings-page/model";
import { type JsonSchema, jsonSchemaOf } from "@isagentready/report/json-schema";
import {
  ReportRequestOutcome,
  ScanPageModel,
  ScanState,
  ScanTargetCheck,
} from "@isagentready/scan-page/model";
import { PageScanModel } from "@isagentready/scan-page/page-scan";
import { Offer, OrderView } from "@isagentready/site-audit-page/model";
import * as Rec from "effect/Record";
import type * as Schema from "effect/Schema";

const wireModelSchemas: Readonly<Record<string, Schema.Top>> = {
  ScanPageModel,
  ScanState,
  ScanTargetCheck,
  ReportRequestOutcome,
  PageScanModel,
  RankingsView,
  UnrankedView,
  HomeView,
  CompareView,
  BenchmarkView,
  MonitoringViewAnswer: ViewAnswer,
  MonitoringActionRequest: ActionRequest,
  MonitoringActionAnswer: ActionAnswer,
  MonitoringLinkAnswer: LinkAnswer,
  MonitoringLegacyAnswer: LegacyAnswer,
  MonitoringOutcomeImportKind: OutcomeImportKind,
  SiteAuditOffer: Offer,
  SiteAuditOrderView: OrderView,
};

/** The JSON Schema document of all internal Worker wire models, keyed under `$defs`. */
export const webModelsDocument = (): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: Rec.map(wireModelSchemas, jsonSchemaOf),
});
