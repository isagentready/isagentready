/**
 * The download of a PDF report by its token. Port of
 * `ReportController.download/2`: verify the token, read the report row,
 * read the private object, count the download.
 *
 * The result has the shape of `ReportDownload` of the scan page unit
 * (`apps/api/src/scanPage/services.ts` on `feat/pages-scan`), so its stub
 * `ReportDownloads.unconfigured` can call `resolveReportDownload`.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { Scanning } from "@isagentready/db/Scanning";
import { verifyDownloadToken } from "@isagentready/rendering/download-token";
import { isPdf } from "@isagentready/rendering/keys";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { DownloadSecrets, RenderBucket, type RenderStorageFailed } from "./services.ts";

type ReportDownload =
  | { readonly state: "ready"; readonly reportId: string; readonly pdf: Uint8Array }
  | { readonly state: "expired" }
  | { readonly state: "invalid" };

/** A token is never longer than this; a longer value is invalid before any work. */
const MAX_TOKEN_LENGTH = 128;

const invalid: ReportDownload = { state: "invalid" };

/**
 * Resolves a token. `invalid` for a bad signature, an unknown report, a
 * missing object and an object that is not a PDF: the answer does not tell
 * which, so a token cannot probe for reports. An R2 failure fails with
 * `RenderStorageFailed`.
 */
export const resolveReportDownload = (
  token: string,
): Effect.Effect<
  ReportDownload,
  QueryError | RenderStorageFailed,
  Scanning | RenderBucket | DownloadSecrets
> =>
  Effect.gen(function* () {
    if (token.length > MAX_TOKEN_LENGTH) {
      return invalid;
    }
    const secrets = yield* DownloadSecrets;
    const check = yield* verifyDownloadToken({
      secrets,
      token,
      nowMillis: yield* Clock.currentTimeMillis,
    });
    if (check._tag === "Invalid") {
      return invalid;
    }
    if (check._tag === "Expired") {
      return { state: "expired" } as const;
    }
    const scanning = yield* Scanning;
    const report = yield* scanning.getReport(check.reportId);
    if (Option.isNone(report)) {
      return invalid;
    }
    const bucket = yield* RenderBucket;
    // A storage failure is an error, not an invalid link: the route answers 503.
    const object = yield* bucket.get(report.value.file_path);
    if (Option.isNone(object) || !isPdf(object.value.bytes)) {
      return invalid;
    }
    yield* scanning.incrementDownloadCount(check.reportId);
    return { state: "ready", reportId: check.reportId, pdf: object.value.bytes } as const;
  });
