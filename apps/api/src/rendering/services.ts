/**
 * The services of the rendering unit. The top-level modules of `apps/api/src`
 * give each one its Cloudflare binding (`RenderServices.ts`); the tests give
 * in-memory versions.
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { GateDecision } from "./gate.ts";

/** An R2 call on the bucket of the rendered files failed. */
export class RenderStorageFailed extends Schema.TaggedError<RenderStorageFailed>()(
  "@isagentready/api/RenderStorageFailed",
  { key: Schema.String, message: Schema.String },
) {}

/** The browser could not render: no session, a CDP failure, the time limit, or no PDF. */
export class RenderFailed extends Schema.TaggedError<RenderFailed>()(
  "@isagentready/api/RenderFailed",
  { reason: Schema.String },
) {}

export interface StoredRender {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly sha256: string | null;
}

/**
 * The private R2 bucket `Renders`: `reports/...pdf` and `og/scan/...png`.
 * No object of it is public; the Worker reads each one.
 */
export class RenderBucket extends Context.Service<
  RenderBucket,
  {
    readonly head: (
      key: string,
    ) => Effect.Effect<Option.Option<{ readonly size: number }>, RenderStorageFailed>;
    readonly get: (key: string) => Effect.Effect<Option.Option<StoredRender>, RenderStorageFailed>;
    /**
     * Writes the object only when no object has the key, in one operation
     * (`onlyIf: { etagDoesNotMatch: "*" }`). Returns `false` and keeps the
     * existing object otherwise.
     */
    readonly create: (
      key: string,
      body: Uint8Array,
      metadata: { readonly contentType: string; readonly sha256: string },
    ) => Effect.Effect<boolean, RenderStorageFailed>;
    readonly remove: (key: string) => Effect.Effect<void, RenderStorageFailed>;
  }
>()("@isagentready/api/RenderBucket") {}

/** Prints the print HTML of a report to a PDF in one browser session. */
export class PdfPrinter extends Context.Service<
  PdfPrinter,
  {
    readonly print: (
      html: string,
    ) => Effect.Effect<
      { readonly pdf: Uint8Array; readonly blockedRequests: number },
      RenderFailed
    >;
  }
>()("@isagentready/api/PdfPrinter") {}

/** The render gate in its Durable Object (`RenderGate.ts`). */
export class RenderSlots extends Context.Service<
  RenderSlots,
  {
    readonly acquire: (holder: string) => Effect.Effect<GateDecision>;
    readonly release: (holder: string) => Effect.Effect<void>;
  }
>()("@isagentready/api/RenderSlots") {}

/** The HMAC secrets of the download tokens. The first signs; each verifies. */
export class DownloadSecrets extends Context.Service<DownloadSecrets, ReadonlyArray<string>>()(
  "@isagentready/api/DownloadSecrets",
) {}
