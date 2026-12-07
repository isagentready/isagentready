/**
 * One PDF for one stored input, for a caller outside the report workflow:
 * the PDF export of a site audit (`SiteAuditController.render_export/2`
 * printed the report HTML at each request).
 *
 * - The R2 key names the input, for example
 *   `site-audits/<run id>/<generation>.pdf`. A stored PDF answers at once,
 *   so a second request does not print again.
 * - A print takes a slot of the render gate (`RenderSlots`), the same gate
 *   as the reports. A full gate or a full day fails with `RenderBusy`: the
 *   caller answers 503 and the client asks again later.
 * - The print has the time limit of the reports, checks `%PDF-` and the
 *   size, and is stored create-only.
 *
 * The HTML must load nothing: `PdfPrinter` fails every request of the page.
 */
import { isPdf, sha256Hex } from "@isagentready/rendering/keys";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ReportConfig } from "./reportPipeline.ts";
import {
  PdfPrinter,
  RenderBucket,
  RenderFailed,
  RenderSlots,
  type RenderStorageFailed,
} from "./services.ts";

/** The render gate has no slot now, or the renders of the day are used up. */
class RenderBusy extends Schema.TaggedError<RenderBusy>()("@isagentready/api/RenderBusy", {
  retryAfterSeconds: Schema.Int,
}) {}

/** The PDF of `html` under `key`: the stored one, or a new print that is stored. */
export const printPdfOnce = (input: {
  readonly key: string;
  readonly html: string;
}): Effect.Effect<
  Uint8Array,
  RenderBusy | RenderFailed | RenderStorageFailed,
  RenderBucket | PdfPrinter | RenderSlots | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const bucket = yield* RenderBucket;
    const stored = yield* bucket.get(input.key);
    if (Option.isSome(stored) && isPdf(stored.value.bytes)) {
      return stored.value.bytes;
    }
    // A holder for each call: two calls with one key take two slots and count two times.
    const holder = `${input.key}#${yield* (yield* SecureRandom.SecureRandom).uuidV4()}`;
    const slots = yield* RenderSlots;
    const decision = yield* slots.acquire(holder);
    if (decision._tag !== "Granted") {
      return yield* new RenderBusy({
        retryAfterSeconds: Math.max(Math.ceil(decision.retryAfterMs / 1000), 1),
      });
    }
    const settings = yield* ReportConfig;
    const printer = yield* PdfPrinter;
    // Another call can have stored the PDF while this call waited for its slot.
    const printed = yield* Effect.gen(function* () {
      const again = yield* bucket.get(input.key);
      if (Option.isSome(again) && isPdf(again.value.bytes)) {
        return { pdf: again.value.bytes, stored: true };
      }
      const fresh = yield* printer.print(input.html);
      return { pdf: fresh.pdf, stored: false };
    }).pipe(
      Effect.timeoutOrElse({
        duration: settings.renderTimeoutMs,
        orElse: () => Effect.fail(new RenderFailed({ reason: "render timeout" })),
      }),
      Effect.ensuring(slots.release(holder)),
    );
    if (printed.stored) {
      return printed.pdf;
    }
    if (!isPdf(printed.pdf) || printed.pdf.length > settings.maxPdfBytes) {
      return yield* new RenderFailed({ reason: "the browser returned no valid PDF" });
    }
    yield* bucket.create(input.key, printed.pdf, {
      contentType: "application/pdf",
      sha256: yield* sha256Hex(printed.pdf),
    });
    return printed.pdf;
  });
