/**
 * The CDP client and the print commands against a scripted browser. The
 * stack lane runs the same code against a real Chromium.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { type CdpSocket, makeCdp } from "../src/rendering/cdp.ts";
import { printPdf } from "../src/rendering/printer.ts";

const encodeJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

interface Sent {
  readonly id: number;
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly sessionId?: string;
}

const isSent = (value: unknown): value is Sent =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "method") === "string";

/** A browser that answers each command from a table and records each one. */
const scriptedBrowser = (
  answer: (sent: Sent, emit: (message: object) => void) => object | undefined,
) => {
  const sent: Array<Sent> = [];
  let listener: (message: string) => void = () => undefined;
  let onClose: () => void = () => undefined;
  const emit = (message: object): void => {
    queueMicrotask(() => listener(Option.getOrElse(encodeJson(message), () => "")));
  };
  const socket: CdpSocket = {
    send: (text) => {
      const parsed = Option.getOrUndefined(decodeJson(text));
      if (!isSent(parsed)) {
        return;
      }
      sent.push(parsed);
      const result = answer(parsed, emit);
      if (result !== undefined) {
        emit({ id: parsed.id, ...result });
      }
    },
    onMessage: (next) => {
      listener = next;
    },
    onClose: (next) => {
      onClose = next;
    },
    close: () => onClose(),
  };
  return { socket, sent, close: () => onClose() };
};

const PDF_BASE64 = btoa("%PDF-1.7 printed");

const happyBrowser = (sent: Sent, emit: (message: object) => void): object | undefined => {
  switch (sent.method) {
    case "Target.createTarget":
      return { result: { targetId: "T1" } };
    case "Target.attachToTarget":
      return { result: { sessionId: "S1" } };
    case "Page.getFrameTree":
      return { result: { frameTree: { frame: { id: "F1" } } } };
    case "Page.setDocumentContent":
      emit({ method: "Fetch.requestPaused", sessionId: "S1", params: { requestId: "R1" } });
      emit({ method: "Fetch.requestPaused", sessionId: "OTHER", params: { requestId: "R2" } });
      return { result: {} };
    case "Page.printToPDF":
      return { result: { stream: "H1" } };
    case "IO.read":
      return { result: { data: PDF_BASE64, base64Encoded: true, eof: true } };
    default:
      return { result: {} };
  }
};

describe("printPdf", () => {
  it.live("sends the print commands, blocks each request of the page and reads the stream", () =>
    Effect.gen(function* () {
      const browser = scriptedBrowser(happyBrowser);
      const result = yield* printPdf(makeCdp(browser.socket), "<html></html>", { maxBytes: 1_000 });
      expect(new TextDecoder().decode(result.pdf)).toBe("%PDF-1.7 printed");
      expect(result.blockedRequests).toBe(1);
      const methods = Arr.map(browser.sent, (entry) => entry.method);
      expect(methods).toEqual([
        "Target.createTarget",
        "Target.attachToTarget",
        "Fetch.enable",
        "Page.enable",
        "Page.getFrameTree",
        "Page.setDocumentContent",
        "Fetch.failRequest",
        "Runtime.evaluate",
        "Page.printToPDF",
        "IO.read",
        "IO.close",
        "Target.closeTarget",
      ]);
      const fetchEnable = Arr.findFirst(browser.sent, (entry) => entry.method === "Fetch.enable");
      expect(fetchEnable._tag === "Some" && fetchEnable.value.params).toEqual({
        patterns: [{ urlPattern: "*" }],
      });
      const failed = Arr.findFirst(browser.sent, (entry) => entry.method === "Fetch.failRequest");
      expect(failed._tag === "Some" && failed.value.params).toEqual({
        requestId: "R1",
        errorReason: "BlockedByClient",
      });
      const print = Arr.findFirst(browser.sent, (entry) => entry.method === "Page.printToPDF");
      expect(print._tag === "Some" && print.value.params["generateTaggedPDF"]).toBe(true);
    }),
  );

  it.live("fails at the byte limit of the PDF", () =>
    Effect.gen(function* () {
      const browser = scriptedBrowser(happyBrowser);
      const exit = yield* Effect.exit(
        printPdf(makeCdp(browser.socket), "<html></html>", { maxBytes: 4 }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );

  it.live("fails with the CDP error of a command", () =>
    Effect.gen(function* () {
      const browser = scriptedBrowser((sent, emit) =>
        sent.method === "Page.printToPDF"
          ? { error: { message: "Printing failed" } }
          : happyBrowser(sent, emit),
      );
      const error = yield* Effect.flip(
        printPdf(makeCdp(browser.socket), "<html></html>", { maxBytes: 1_000 }),
      );
      expect(error).toMatchObject({ method: "Page.printToPDF", reason: "Printing failed" });
    }),
  );

  it.live("fails each waiting command when the connection closes", () =>
    Effect.gen(function* () {
      const browser = scriptedBrowser(() => undefined);
      const cdp = makeCdp(browser.socket);
      const fiber = yield* Effect.forkChild(cdp.call("Target.createTarget", {}));
      yield* Effect.sleep("10 millis");
      browser.close();
      expect(Exit.isFailure(yield* Fiber.await(fiber))).toBe(true);
      expect(Exit.isFailure(yield* Effect.exit(cdp.call("Page.enable", {})))).toBe(true);
    }),
  );
});
