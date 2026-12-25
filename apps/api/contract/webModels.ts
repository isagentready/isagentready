/**
 * The JSON Schema document of every schema-based internal Worker wire model
 * that travels between the API Worker and the web Worker.
 *
 * Hand-read endpoints that decode individual fields without a shared Effect
 * Schema (`GET /health`, `POST /internal/web/scans`,
 * `POST /internal/web/page-scans`, `POST /internal/web/site-audits/checkout`,
 * `POST /internal/web/site-audits/access`, and
 * `POST /internal/web/site-audits/orders/:id/{recheck,retry,resume,access-link}`)
 * are outside this snapshot.
 *
 * `apps/api/contract/web-models.json` holds the committed snapshot of this
 * document. `pnpm api:contract` and the contract unit tests verify that the
 * live schemas match the snapshot with no drift and no breaking change against
 * the base git ref.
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
  ScanExport,
  ScannedDomains,
  ScanPageModel,
  ScanState,
  ScanTargetCheck,
} from "@isagentready/scan-page/model";
import { PageScanExport, PageScanModel } from "@isagentready/scan-page/page-scan";
import { Offer, OrderView } from "@isagentready/site-audit-page/model";
import { LlmsReply, RobotsReply, StructuredDataReply } from "@isagentready/tools/wire";
import * as Rec from "effect/Record";
import type * as Schema from "effect/Schema";

const wireModelSchemas: Readonly<Record<string, Schema.Top>> = {
  ScanPageModel,
  ScanState,
  ScanTargetCheck,
  ReportRequestOutcome,
  ScanExport,
  ScannedDomains,
  PageScanModel,
  PageScanExport,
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
  RobotsReply,
  LlmsReply,
  StructuredDataReply,
};

/** The JSON Schema document of all schema-based internal Worker wire models, keyed under `$defs`. */
export const webModelsDocument = (): JsonSchema => ({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: Rec.map(wireModelSchemas, jsonSchemaOf),
});
