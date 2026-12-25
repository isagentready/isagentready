/**
 * The OG image of a scan. Port of `OgImageController.show/2` and
 * `OgImageGenerator.get_or_generate/3`.
 *
 * - The image of one scan is one R2 object, `og/scan/<scan id>/v<version>.png`.
 *   A request reads it. Only a miss renders, and a lock per scan lets one
 *   request render; the others get the fallback until the object exists.
 * - A render costs Worker CPU (resvg), no browser session. The frame limits
 *   `/og/` to the API bucket (100 requests an hour per client address); a
 *   miss also takes a unit of `og-render:<address>` (20 an hour), and the
 *   global gate `og-daily` bounds the renders of one day.
 * - When the store of a new image fails, the request still gets the image. The
 *   next request renders it again.
 * - The fallback is a redirect to the static default image.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import type { ReportV3 } from "@isagentready/report/schema";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { Scanning } from "@isagentready/db/Scanning";
import { isUuid, OG_CARD_VERSION, ogObjectKey, sha256Hex } from "@isagentready/rendering/keys";
import { type OgHeadline, ogCardSvg, ogModel } from "@isagentready/rendering/og-card";
import { ogCardV4 } from "@isagentready/rendering/og-card-v4";
import { type ReportSite, reportV4Model } from "@isagentready/rendering/report-v4-model";
import { type OgRenderFailed, ogPng } from "@isagentready/rendering/og-png";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import { publicWebsiteDomain } from "../scans/websiteDomain.ts";
import { RenderBucket, type RenderStorageFailed } from "./services.ts";
import { v3CategoryHeadline } from "./siteHeadline.ts";
import { loadReport } from "./storedReport.ts";
import { renderTexts } from "./texts.ts";

/** Misses that one client address may render in an hour. */
const OG_RENDERS_PER_IP_PER_HOUR = 20;

/** The locks of the OG renders: one per scan, and one for the day. */
export class OgLocks extends Context.Service<
  OgLocks,
  {
    /**
     * Takes the lock of the scan and a unit of the day. `busy`: another
     * request renders the scan. `over_budget`: the day is full, and the lock
     * of the scan is free again.
     */
    readonly take: (
      scanId: string,
      holder: string,
    ) => Effect.Effect<"taken" | "busy" | "over_budget">;
    readonly free: (scanId: string, holder: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/OgLocks") {}

/** The TrueType bytes of the card fonts, loaded on demand when a card renders. */
export class OgFonts extends Context.Service<
  OgFonts,
  { readonly load: Effect.Effect<ReadonlyArray<Uint8Array>> }
>()("@isagentready/api/OgFonts") {}

type OgImage =
  | {
      readonly _tag: "Image";
      readonly png: Uint8Array;
      readonly scanId: string;
      /** The URL named the scan: the image never changes. */
      readonly pinned: boolean;
    }
  | { readonly _tag: "Fallback"; readonly reason: string };

const fallback = (reason: string): OgImage => ({ _tag: "Fallback", reason });

/** The completed scan of the request: the named scan, or the latest scan of the domain. */
const resolveScan = (
  domain: string,
  scanId: string | undefined,
): Effect.Effect<Option.Option<string>, QueryError, Scanning> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    if (scanId === undefined) {
      return yield* scanning.latestCompletedScanIdByDomain(domain);
    }
    if (!isUuid(scanId)) {
      return Option.none();
    }
    return Option.map(
      yield* scanning.scanForDomain(domain, scanId, { completedOnly: true }),
      (scan) => scan.id,
    );
  });

/**
 * The headline of a v3 card: the headline of the scan page of the site. On
 * WebMCP Audit the card names the protocol category that the score measures.
 */
const v3Headline = (scan: StoredScan, report: ReportV3, site: ReportSite): OgHeadline =>
  v3CategoryHeadline(scan, report, site, renderTexts("en")) ?? {
    score: report.overall_score,
    grade: report.letter_grade,
  };

/**
 * The SVG of the OG card of a stored scan on a site. The card shows the
 * headline of the scan page of the site.
 */
export const ogCard = (scan: StoredScan, report: ReportV3 | ReportV4, site: ReportSite): string =>
  report.schema_version === "4"
    ? ogCardV4(reportV4Model(report, site), renderTexts("en"))
    : ogCardSvg(ogModel(report, v3Headline(scan, report, site)), renderTexts("en"));

const render = (
  scanId: string,
  domain: string,
  site: ReportSite,
): Effect.Effect<
  Option.Option<Uint8Array>,
  QueryError | ScanDocumentError | OgRenderFailed,
  Scanning | ScanDocumentStore | RenderBucket | OgFonts
> =>
  Effect.gen(function* () {
    const loaded = yield* loadReport(scanId, domain, { locale: "en" });
    if (Option.isNone(loaded)) {
      return Option.none();
    }
    const fonts = yield* (yield* OgFonts).load;
    const png = yield* ogPng(ogCard(loaded.value.scan, loaded.value.report, site), fonts);
    const bucket = yield* RenderBucket;
    // The store only saves the next render: a failed store must not lose this image.
    yield* bucket
      .create(ogObjectKey(scanId, OG_CARD_VERSION, site), png, {
        contentType: "image/png",
        sha256: yield* sha256Hex(png),
      })
      .pipe(
        Effect.catchTag("@isagentready/api/RenderStorageFailed", (error) =>
          Effect.logWarning("OG image store failed").pipe(
            Effect.annotateLogs({ scanId, reason: error._tag }),
          ),
        ),
      );
    return Option.some(png);
  });

/**
 * The OG image of `domain` (and of `scanId` when the URL names one). The
 * card of WebMCP Audit shows the Agent interfaces score, as its report page.
 */
const MAX_ROUTE_DOMAIN_LENGTH = 2048;

export const ogImage = (input: {
  readonly domain: string;
  readonly scanId: string | undefined;
  readonly site: ReportSite;
  readonly clientIp: string;
  readonly holder: string;
}): Effect.Effect<
  OgImage,
  QueryError | ScanDocumentError | RenderStorageFailed,
  Scanning | ScanDocumentStore | RenderBucket | RequestQuota | OgLocks | OgFonts
> =>
  Effect.gen(function* () {
    // The bound is on UTF-16 code units: a Unicode domain of a 253-byte ASCII host can be longer.
    const domain =
      input.domain.length > MAX_ROUTE_DOMAIN_LENGTH
        ? undefined
        : yield* publicWebsiteDomain(input.domain);
    if (domain === undefined) {
      return fallback("invalid_domain");
    }
    const scanId = yield* resolveScan(domain, input.scanId);
    if (Option.isNone(scanId)) {
      return fallback("no_completed_scan");
    }
    const pinned = input.scanId !== undefined;
    const bucket = yield* RenderBucket;
    const cached = yield* bucket.get(ogObjectKey(scanId.value, OG_CARD_VERSION, input.site));
    if (Option.isSome(cached)) {
      return { _tag: "Image", png: cached.value.bytes, scanId: scanId.value, pinned } as const;
    }
    const quota = yield* RequestQuota;
    const hit = yield* quota.hit(`og-render:${input.clientIp}`, OG_RENDERS_PER_IP_PER_HOUR);
    if (hit._tag === "Denied") {
      return fallback("rate_limited");
    }
    const locks = yield* OgLocks;
    const taken = yield* locks.take(scanId.value, input.holder);
    if (taken !== "taken") {
      return fallback(taken === "busy" ? "render_in_progress" : "daily_budget");
    }
    // Another request can have stored the image between the read above and the lock.
    const stored = yield* bucket
      .get(ogObjectKey(scanId.value, OG_CARD_VERSION, input.site))
      .pipe(Effect.tapError(() => locks.free(scanId.value, input.holder)));
    if (Option.isSome(stored)) {
      yield* locks.free(scanId.value, input.holder);
      return { _tag: "Image", png: stored.value.bytes, scanId: scanId.value, pinned } as const;
    }
    const png = yield* render(scanId.value, domain, input.site).pipe(
      Effect.catchTag("@isagentready/rendering/OgRenderFailed", (error) =>
        Effect.as(
          Effect.logError("OG render failed").pipe(
            Effect.annotateLogs({ scanId: scanId.value, reason: error.reason }),
          ),
          Option.none(),
        ),
      ),
      Effect.ensuring(locks.free(scanId.value, input.holder)),
    );
    return Option.match(png, {
      onNone: () => fallback("no_report"),
      onSome: (bytes) => ({ _tag: "Image", png: bytes, scanId: scanId.value, pinned }) as const,
    });
  });
