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
 * - The fallback is a redirect to the static default image.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { isUuid, OG_CARD_VERSION, ogObjectKey, sha256Hex } from "@isagentready/rendering/keys";
import { ogCardSvg, ogModel } from "@isagentready/rendering/og-card";
import { ogCardV4 } from "@isagentready/rendering/og-card-v4";
import { reportV4Model } from "@isagentready/rendering/report-v4-model";
import { type OgRenderFailed, ogPng } from "@isagentready/rendering/og-png";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import { publicDomain } from "../scans/target.ts";
import { RenderBucket, type RenderStorageFailed } from "./services.ts";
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

/** The TrueType bytes of the card fonts. The Worker decodes them one time. */
export class OgFonts extends Context.Service<OgFonts, ReadonlyArray<Uint8Array>>()(
  "@isagentready/api/OgFonts",
) {}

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

const render = (
  scanId: string,
  domain: string,
): Effect.Effect<
  Option.Option<Uint8Array>,
  QueryError | ScanDocumentError | RenderStorageFailed | OgRenderFailed,
  Scanning | ScanDocumentStore | RenderBucket | OgFonts
> =>
  Effect.gen(function* () {
    const loaded = yield* loadReport(scanId, domain, { locale: "en" });
    if (Option.isNone(loaded)) {
      return Option.none();
    }
    const png = yield* ogPng(
      loaded.value.report.schema_version === "4"
        ? ogCardV4(reportV4Model(loaded.value.report), renderTexts("en"))
        : ogCardSvg(ogModel(loaded.value.report), renderTexts("en")),
      yield* OgFonts,
    );
    const bucket = yield* RenderBucket;
    yield* bucket.create(ogObjectKey(scanId), png, {
      contentType: "image/png",
      sha256: yield* sha256Hex(png),
    });
    return Option.some(png);
  });

/** The OG image of `domain` (and of `scanId` when the URL names one). */
export const ogImage = (input: {
  readonly domain: string;
  readonly scanId: string | undefined;
  readonly clientIp: string;
  readonly holder: string;
}): Effect.Effect<
  OgImage,
  QueryError | ScanDocumentError | RenderStorageFailed,
  Scanning | ScanDocumentStore | RenderBucket | RequestQuota | OgLocks | OgFonts
> =>
  Effect.gen(function* () {
    const domain =
      input.domain.length > 253 ? undefined : publicDomain(Str.toLowerCase(input.domain));
    if (domain === undefined) {
      return fallback("invalid_domain");
    }
    const scanId = yield* resolveScan(domain, input.scanId);
    if (Option.isNone(scanId)) {
      return fallback("no_completed_scan");
    }
    const pinned = input.scanId !== undefined;
    const bucket = yield* RenderBucket;
    const cached = yield* bucket.get(ogObjectKey(scanId.value, OG_CARD_VERSION));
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
      .get(ogObjectKey(scanId.value, OG_CARD_VERSION))
      .pipe(Effect.tapError(() => locks.free(scanId.value, input.holder)));
    if (Option.isSome(stored)) {
      yield* locks.free(scanId.value, input.holder);
      return { _tag: "Image", png: stored.value.bytes, scanId: scanId.value, pinned } as const;
    }
    const png = yield* render(scanId.value, domain).pipe(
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
