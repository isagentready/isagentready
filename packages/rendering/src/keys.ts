/**
 * The R2 key forms of the rendered files. A key holds ids and versions only,
 * never a domain or an e-mail address.
 */
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";

/**
 * The version of the PDF template. A change of the template that changes
 * the output raises it. A stored PDF keeps the version that rendered it.
 */
export const REPORT_TEMPLATE_VERSION = 7;

/**
 * The version of the OG card. A raise renders each OG image again on its
 * next request; the old objects stay until the lifecycle rule removes them.
 * The scan page puts the version in the image URL (`v`), so a cache that
 * holds an immutable card of the old version does not serve it again.
 */
export const OG_CARD_VERSION = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether a value is a lower-case UUID, the form of every id in D1. */
export const isUuid = (value: string): boolean => UUID.test(value);

/**
 * `reports/<request date>/<request id>.pdf`. Port of
 * `ReportGenerator.storage_key/1`: the converted reports keep their keys.
 */
export const reportObjectKey = (requestId: string, requestInsertedAtMillis: number): string =>
  `reports/${DateTime.formatIsoDateUtc(DateTime.makeUnsafe(requestInsertedAtMillis))}/${requestId}.pdf`;

/**
 * `og/scan/<scan id>/v<version>.png`: one object per scan and card version.
 * The card of WebMCP Audit shows another score, so it has its own object:
 * `og/scan/<scan id>/v<version>-webmcpaudit.png`.
 */
export const ogObjectKey = (
  scanId: string,
  version: number = OG_CARD_VERSION,
  site: "isagentready" | "webmcpaudit" = "isagentready",
): string => `og/scan/${scanId}/v${version}${site === "isagentready" ? "" : `-${site}`}.png`;

/**
 * The static share image of each site, for a page without its own image. A new
 * design gets a new file name: social sites cache an image by its URL.
 */
export const SHARE_IMAGE_PATH = {
  isagentready: "/images/share-card.png",
  webmcpaudit: "/images/share-card-webmcpaudit.png",
} as const;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const startsWith = (bytes: Uint8Array, magic: ReadonlyArray<number>): boolean =>
  bytes.length >= magic.length && Arr.every(magic, (byte, index) => bytes[index] === byte);

/** Whether the bytes start with `%PDF-`. */
export const isPdf = (bytes: Uint8Array): boolean => startsWith(bytes, PDF_MAGIC);

/** Whether the bytes start with the PNG signature. */
export const isPng = (bytes: Uint8Array): boolean => startsWith(bytes, PNG_MAGIC);

/** The lower-case hex SHA-256 of the bytes. */
export const sha256Hex = (bytes: Uint8Array): Effect.Effect<string> =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(bytes))),
    (digest) => Hex.encode(new Uint8Array(digest)),
  );
