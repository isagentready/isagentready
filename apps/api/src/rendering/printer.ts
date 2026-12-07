/**
 * Prints one HTML document to PDF in a browser of Browser Rendering, over
 * CDP. The document comes from `reportHtml` and loads nothing; this layer
 * also blocks every request, so a mistake in the template cannot load a
 * resource either:
 *
 * - `Fetch.enable` with the pattern `*` pauses each request of the page, and
 *   the client fails it at once (`BlockedByClient`). `data:` URIs are no
 *   requests, so the fonts still load.
 * - The page is `about:blank` with `Page.setDocumentContent`: there is no
 *   URL to navigate, and the page has no origin of this service.
 * - The PDF comes back as a stream in chunks of 256 KiB, read up to a byte
 *   limit, so one large answer cannot pass the WebSocket message limit.
 */
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { type Cdp, CdpFailed } from "./cdp.ts";

/** The paper of the Elixir report: A4 in inches, no margin. */
const A4 = { paperWidth: 8.27, paperHeight: 11.69 } as const;

const CHUNK_BYTES = 256 * 1024;

interface PrintResult {
  readonly pdf: Uint8Array;
  /** The requests that the page tried and the client failed. 0 for a correct template. */
  readonly blockedRequests: number;
}

const field = (record: Readonly<Record<string, unknown>>, key: string): unknown => record[key];

const stringField = (
  method: string,
  record: Readonly<Record<string, unknown>>,
  key: string,
): Effect.Effect<string, CdpFailed> => {
  const value = field(record, key);
  return typeof value === "string"
    ? Effect.succeed(value)
    : Effect.fail(new CdpFailed({ method, reason: `no ${key} in the answer` }));
};

/** The id of the main frame from `Page.getFrameTree`. */
const frameIdOf = (tree: Readonly<Record<string, unknown>>): Effect.Effect<string, CdpFailed> => {
  const frameTree = field(tree, "frameTree");
  const frame =
    typeof frameTree === "object" && frameTree !== null
      ? Reflect.get(frameTree, "frame")
      : undefined;
  const id = typeof frame === "object" && frame !== null ? Reflect.get(frame, "id") : undefined;
  return typeof id === "string"
    ? Effect.succeed(id)
    : Effect.fail(new CdpFailed({ method: "Page.getFrameTree", reason: "no frame id" }));
};

/** Reads a CDP stream to its end, or fails at the byte limit. */
const readStream = (
  cdp: Cdp,
  handle: string,
  sessionId: string,
  maxBytes: number,
): Effect.Effect<Uint8Array, CdpFailed> =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];
    let total = 0;
    let eof = false;
    while (!eof) {
      const answer = yield* cdp.call("IO.read", { handle, size: CHUNK_BYTES }, sessionId);
      const data = field(answer, "data");
      const text = typeof data === "string" ? data : "";
      const bytes =
        field(answer, "base64Encoded") === true
          ? Result.getOrElse(Base64.decode(text), () => new Uint8Array())
          : new TextEncoder().encode(text);
      total += bytes.length;
      if (total > maxBytes) {
        return yield* new CdpFailed({ method: "IO.read", reason: `PDF over ${maxBytes} bytes` });
      }
      chunks.push(bytes);
      eof = field(answer, "eof") === true;
    }
    yield* Effect.ignore(cdp.call("IO.close", { handle }, sessionId));
    const pdf = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      pdf.set(chunk, offset);
      offset += chunk.length;
    }
    return pdf;
  });

/** Prints the HTML to a tagged A4 PDF with printed backgrounds. */
export const printPdf = (
  cdp: Cdp,
  html: string,
  options: { readonly maxBytes: number },
): Effect.Effect<PrintResult, CdpFailed> =>
  Effect.gen(function* () {
    const target = yield* cdp.call("Target.createTarget", { url: "about:blank" });
    const targetId = yield* stringField("Target.createTarget", target, "targetId");
    const attached = yield* cdp.call("Target.attachToTarget", { targetId, flatten: true });
    const sessionId = yield* stringField("Target.attachToTarget", attached, "sessionId");
    let blockedRequests = 0;
    cdp.onEvent((event) => {
      if (event.method === "Fetch.requestPaused" && event.sessionId === sessionId) {
        const requestId = event.params["requestId"];
        if (typeof requestId === "string") {
          blockedRequests += 1;
          cdp.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId);
        }
      }
    });
    yield* cdp.call("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);
    yield* cdp.call("Page.enable", {}, sessionId);
    const frameId = yield* frameIdOf(yield* cdp.call("Page.getFrameTree", {}, sessionId));
    yield* cdp.call("Page.setDocumentContent", { frameId, html }, sessionId);
    yield* cdp.call(
      "Runtime.evaluate",
      {
        expression: "document.fonts.ready.then(() => document.fonts.size)",
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    const printed = yield* cdp.call(
      "Page.printToPDF",
      {
        ...A4,
        marginTop: 0,
        marginBottom: 0,
        marginLeft: 0,
        marginRight: 0,
        printBackground: true,
        preferCSSPageSize: true,
        generateTaggedPDF: true,
        generateDocumentOutline: true,
        transferMode: "ReturnAsStream",
      },
      sessionId,
    );
    const handle = yield* stringField("Page.printToPDF", printed, "stream");
    const pdf = yield* readStream(cdp, handle, sessionId, options.maxBytes);
    yield* Effect.ignore(cdp.call("Target.closeTarget", { targetId }));
    return { pdf, blockedRequests };
  });
