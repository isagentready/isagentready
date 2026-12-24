import type { ReportRow } from "@isagentready/db/Rows";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { Locale } from "@isagentready/i18n";
import type { ReportCopy } from "@isagentready/leads/Emails";
import { LeadMailContent } from "@isagentready/leads/Jobs";
import { MailFailed } from "@isagentready/mail/Mailer";
import { signDownloadToken } from "@isagentready/rendering/download-token";
import { colourBandsOf } from "@isagentready/scanner/current-version";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { DownloadSecrets } from "../rendering/services.ts";
import { loadDocument, projectionBuilder } from "../reports/builder.ts";

/** The tone of the score, in the colours of the methodology version of the scan. */
const scoreTone = (
  score: number | null,
  grade: string | null,
  version: string | null,
): ReportCopy["tone"] => {
  if (score === null || grade === null) return "neutral";
  const { high, mid } = colourBandsOf(version);
  if (score >= high[0]) return "success";
  return score >= mid[0] ? "warning" : "danger";
};

const reportCopy = (report: ReportRow, locale: Locale) =>
  Effect.gen(function* () {
    const secret = (yield* DownloadSecrets)[0];
    if (secret === undefined) return yield* new MailFailed({ reason: "unavailable" });
    const detail = yield* (yield* Scanning).getScanDetail(report.scan_id);
    if (Option.isNone(detail) || detail.value.scan.document_sha256 === null) {
      return yield* new MailFailed({ reason: "failed" });
    }
    const { domain } = detail.value.website;
    const { scan } = yield* loadDocument(report.scan_id, detail.value.scan.document_sha256);
    const projection = projectionBuilder.canonicalScanProjection(scan, domain);
    if (Result.isFailure(projection)) return yield* new MailFailed({ reason: "failed" });
    const token = yield* signDownloadToken({
      reportId: report.id,
      secret,
      nowMillis: yield* Clock.currentTimeMillis,
    });
    const { overall_score: score, letter_grade: grade } = projection.success;
    return {
      domain,
      score,
      grade,
      tone: scoreTone(score, grade, scan.methodology_version ?? null),
      downloadPath: `/${locale}/reports/${token}`,
    };
  }).pipe(
    Effect.catchTags({
      "@isagentready/db/DatabaseError": () =>
        Effect.fail(new MailFailed({ reason: "unavailable" })),
      "@isagentready/db/LimitExceeded": () => Effect.fail(new MailFailed({ reason: "failed" })),
      "@isagentready/db/ScanDocumentError": (error) =>
        Effect.fail(
          new MailFailed({ reason: error.reason === "storage" ? "unavailable" : "failed" }),
        ),
    }),
  );

export const leadMailContentLayer = (
  origin: string,
): Layer.Layer<LeadMailContent, never, Scanning | ScanDocumentStore | DownloadSecrets> =>
  Layer.effect(
    LeadMailContent,
    Effect.map(Effect.context<Scanning | ScanDocumentStore | DownloadSecrets>(), (services) => ({
      origin,
      report: (row, locale) => reportCopy(row, locale).pipe(Effect.provideContext(services)),
    })),
  );
