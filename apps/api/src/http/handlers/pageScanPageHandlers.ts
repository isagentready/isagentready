/**
 * The handlers of the page of a page scan. A read spends one unit of the
 * bucket `web_read:<ip>` of the scan page. A start has the limits of
 * `POST /api/v2/page-scans`.
 */
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import {
  loadPageScan,
  loadPageScanExport,
  loadPageScanState,
  type PageScanQuery,
} from "../../scanPage/loadPageScan.ts";
import type { InitiationSettings } from "../../scans/initiation.ts";
import { PageScansApi } from "../Api.ts";
import { jsonResponse } from "../frame/problem.ts";
import type { GroupLayer } from "../services.ts";
import { startWebPageScan } from "./pageScanHandlers.ts";
import { localeOf, notFound, scanPageLimits, searchParams, withLimit } from "./webReads.ts";

const pageScanQuery = Effect.map(searchParams, (params): PageScanQuery => ({
  domain: params.get("domain") ?? "",
  scanId: params.get("scan_id") ?? "",
  locale: localeOf(params.get("locale")),
}));

/** A read of the visitor: its value as JSON, or 404 without a value. */
const read = <A, E, R>(value: Effect.Effect<Option.Option<A>, E, R>) =>
  withLimit(
    "web_read",
    scanPageLimits.read,
    Effect.flatMap(
      value,
      Option.match({
        onNone: () => notFound,
        onSome: (found) => Effect.succeed(jsonResponse(found)),
      }),
    ),
  ).pipe(Effect.orDie);

/** The handlers of the group. */
export const pageScanPageHandlers = (
  settings: InitiationSettings,
): GroupLayer<"pageScanPage", "PageScansApi"> =>
  HttpApiBuilder.group(PageScansApi, "pageScanPage", (group) =>
    group
      .handle("pageScanPage", () =>
        read(Effect.flatMap(pageScanQuery, (query) => Effect.asSome(loadPageScan(query)))),
      )
      .handle("pageScanExport", () =>
        read(
          Effect.gen(function* () {
            const params = yield* searchParams;
            return yield* loadPageScanExport(
              yield* pageScanQuery,
              params.get("format") === "prompt" ? "prompt" : "markdown",
            );
          }),
        ),
      )
      .handle("pageScanState", ({ params }) => read(loadPageScanState(params.id)))
      .handle("startWebPageScan", () => startWebPageScan(settings)),
  );
