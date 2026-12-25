/**
 * The Cloudflare side of the rendering unit: the bindings (the Browser
 * Rendering binding, the R2 bucket of the scan pipeline, the render gate),
 * the service layers on them, the report workflow and the routes.
 *
 * Storage: the PDFs (`reports/<request date>/<request id>.pdf`) and the OG
 * images (`og/scan/<scan id>/v<version>.png`) live in the private R2 bucket
 * of the scan documents, next to `scans/` and `favicons/`. No object is
 * public: the Worker reads each one.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import { SqlBatch } from "@isagentready/db/Sql";
import { Leads } from "@isagentready/db/Leads";
import { ogFontBytes } from "@isagentready/rendering/fonts";
import { initWasm } from "@resvg/resvg-wasm";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Workflows from "alchemy/Workflows";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { makeCdp, type CdpSocket } from "./rendering/cdp.ts";
import { OgFonts, OgLocks } from "./rendering/og.ts";
import { printPdf } from "./rendering/printer.ts";
import {
  gatePolicy,
  ReportConfig,
  type ReportSettings,
  ReportWorkflow,
  reportPipeline,
} from "./rendering/reportPipeline.ts";
import {
  DownloadSecrets,
  PdfPrinter,
  RenderBucket,
  RenderFailed,
  RenderSlots,
  RenderStorageFailed,
} from "./rendering/services.ts";
import { testHooksConfig } from "./config/testLane.ts";
import { LeadMailOutbox, reportMailerLayer } from "./LeadMailOutbox.ts";
import { downloadSecretsConfig } from "./rendering/downloadSecrets.ts";
import { RenderGate } from "./RenderGate.ts";
import { bindScanStorage, pipelineServicesLayer } from "./ScanServices.ts";

/** The settings of the report renders. The stack lane lowers the waits. */
export const reportSettingsConfig: Effect.Effect<ReportSettings, Config.ConfigError> = Effect.gen(
  function* () {
    const defaults = yield* ReportConfig;
    return {
      ...defaults,
      capacity: yield* Config.Int("REPORT_RENDER_CAPACITY").pipe(
        Config.withDefault(defaults.capacity),
      ),
      dailyBudget: yield* Config.Int("REPORT_RENDERS_PER_DAY").pipe(
        Config.withDefault(defaults.dailyBudget),
      ),
      gatePollMs: yield* Config.Int("REPORT_GATE_POLL_MS").pipe(
        Config.withDefault(defaults.gatePollMs),
      ),
    };
  },
);

/** The prints of this isolate, for the test hooks. */
export const printStats = { prints: 0, lastBlockedRequests: 0 };

/** The bindings of the rendering unit. */
export const bindRendering = Effect.gen(function* () {
  const storage = yield* bindScanStorage;
  const browser = yield* Cloudflare.Browser("BROWSER");
  const gates = yield* RenderGate;
  const secrets = yield* downloadSecretsConfig;
  const testHooks = yield* testHooksConfig;
  return { storage, browser, gates, secrets, testHooks };
});

type RenderBindings = Effect.Success<typeof bindRendering>;

const storageError = (key: string) => (error: { readonly message: string }) =>
  new RenderStorageFailed({ key, message: error.message });

const renderBucketLayer = (bindings: RenderBindings) =>
  Layer.effect(
    RenderBucket,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const bucket = bindings.storage.bucket;
      return RenderBucket.of({
        head: (key) =>
          bucket.head(key).pipe(
            Effect.map((object) =>
              object === null ? Option.none() : Option.some({ size: object.size }),
            ),
            Effect.mapError(storageError(key)),
            Effect.provideContext(context),
          ),
        get: (key) =>
          bucket.get(key).pipe(
            Effect.flatMap((object) =>
              object === null
                ? Effect.succeedNone
                : Effect.map(object.bytes(), (bytes) =>
                    Option.some({
                      bytes,
                      contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
                      sha256: object.customMetadata?.["sha256"] ?? null,
                    }),
                  ),
            ),
            Effect.mapError(storageError(key)),
            Effect.provideContext(context),
          ),
        create: (key, body, metadata) =>
          bucket
            .put(key, body, {
              onlyIf: { etagDoesNotMatch: "*" },
              httpMetadata: { contentType: metadata.contentType },
              customMetadata: { sha256: metadata.sha256 },
            })
            .pipe(
              Effect.map((object) => object !== null),
              Effect.mapError(storageError(key)),
              Effect.provideContext(context),
            ),
        remove: (key) =>
          bucket
            .delete(key)
            .pipe(Effect.mapError(storageError(key)), Effect.provideContext(context)),
      });
    }),
  );

/** The path of the CDP endpoint of the binding: acquire a session and connect in one request. */
const DEVTOOLS_PATH = "https://browser/v1/devtools/browser";

/** The part of a Workers WebSocket that the CDP client uses. */
interface BrowserSocket {
  readonly send: (message: string) => void;
  readonly close: () => void;
  readonly addEventListener: (
    type: "message" | "close" | "error",
    listener: (event: object) => void,
  ) => void;
}

const socketOf = (socket: BrowserSocket): CdpSocket => {
  let onText: (message: string) => void = () => undefined;
  let onEnd: () => void = () => undefined;
  socket.addEventListener("message", (event) => {
    const data: unknown = Reflect.get(event, "data");
    if (typeof data === "string") {
      onText(data);
    }
  });
  socket.addEventListener("close", () => onEnd());
  socket.addEventListener("error", () => onEnd());
  return {
    send: (message) => socket.send(message),
    onMessage: (listener) => {
      onText = listener;
    },
    onClose: (listener) => {
      onEnd = listener;
    },
    close: () => socket.close(),
  };
};

/**
 * One browser session per print. The session ends with `Browser.close`, so
 * the billed time ends with the print and not at the keep-alive limit.
 */
const pdfPrinterLayer = (bindings: RenderBindings) =>
  Layer.effect(
    PdfPrinter,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      PdfPrinter.of({
        print: (html) =>
          Effect.gen(function* () {
            printStats.prints += 1;
            if (bindings.testHooks.failFirstPrint && printStats.prints === 1) {
              return yield* new RenderFailed({ reason: "test hook: the first print fails" });
            }
            const response = yield* bindings.browser
              .fetch(DEVTOOLS_PATH, { headers: { Upgrade: "websocket" } })
              .pipe(Effect.mapError((error) => new RenderFailed({ reason: error.message })));
            const socket = response.webSocket;
            if (socket === null) {
              return yield* new RenderFailed({
                reason: `no browser session (HTTP ${response.status})`,
              });
            }
            socket.accept();
            const cdp = makeCdp(socketOf(socket));
            return yield* printPdf(cdp, html, { maxBytes: 10 * 1024 * 1024 }).pipe(
              Effect.tap((printed) =>
                Effect.sync(() => {
                  printStats.lastBlockedRequests = printed.blockedRequests;
                }),
              ),
              Effect.mapError(
                (error) => new RenderFailed({ reason: `${error.method}: ${error.reason}` }),
              ),
              Effect.ensuring(
                Effect.andThen(
                  Effect.ignore(Effect.timeout(cdp.call("Browser.close", {}), "2 seconds")),
                  cdp.close,
                ),
              ),
            );
          }).pipe(Effect.provideContext(context)),
      }),
    ),
  );

const renderSlotsLayer = (bindings: RenderBindings, settings: ReportSettings) =>
  Layer.effect(
    RenderSlots,
    Effect.map(Effect.context<RuntimeContext>(), (context) => {
      const gate = () => bindings.gates.getByName("reports");
      return RenderSlots.of({
        acquire: (holder) =>
          gate()
            .acquire({ holder, policy: gatePolicy(settings) })
            .pipe(
              // A gate that fails counts as busy: the step waits and asks again.
              Effect.catchCause(() =>
                Effect.succeed({ _tag: "Busy" as const, retryAfterMs: settings.gatePollMs }),
              ),
              Effect.provideContext(context),
            ),
        release: (holder) =>
          gate().release(holder).pipe(Effect.ignore, Effect.provideContext(context)),
      });
    }),
  );

/** The OG locks: one gate per scan (one holder), and the gate of the day. */
const OG_DAILY_RENDERS = 5_000;
const OG_LOCK_MS = 30_000;

const ogLocksLayer = (bindings: RenderBindings) =>
  Layer.effect(
    OgLocks,
    Effect.map(Effect.context<RuntimeContext>(), (context) =>
      OgLocks.of({
        take: (scanId, holder) =>
          Effect.gen(function* () {
            const lock = bindings.gates.getByName(`og:${scanId}`);
            const taken = yield* lock.acquire({
              holder,
              policy: { capacity: 1, leaseMs: OG_LOCK_MS, dailyBudget: 1_000_000 },
            });
            if (taken._tag !== "Granted") {
              return "busy" as const;
            }
            const day = yield* bindings.gates.getByName("og-daily").acquire({
              holder: scanId,
              policy: { capacity: 1_000_000, leaseMs: OG_LOCK_MS, dailyBudget: OG_DAILY_RENDERS },
            });
            if (day._tag !== "Granted") {
              // The lock of the scan goes back at once, so the next request can render tomorrow.
              yield* lock.release(holder);
              return "over_budget" as const;
            }
            return "taken" as const;
          }).pipe(
            Effect.catchCause(() => Effect.succeed("busy" as const)),
            Effect.provideContext(context),
          ),
        free: (scanId, holder) =>
          Effect.all([
            bindings.gates.getByName(`og:${scanId}`).release(holder),
            bindings.gates.getByName("og-daily").release(scanId),
          ]).pipe(Effect.ignore, Effect.provideContext(context)),
      }),
    ),
  );

/**
 * resvg needs its WebAssembly module one time per isolate. The import is
 * dynamic: Alchemy evaluates this module in Node when it resolves the stack,
 * and Node cannot load the module as an ES module. Only a render in the
 * Worker loads it; the bundler uploads the file as a compiled module.
 */
let resvgInit: Promise<void> | undefined;
const resvgReady = Effect.promise(() => {
  resvgInit ??= import("@resvg/resvg-wasm/index_bg.wasm").then((module) =>
    initWasm(module.default),
  );
  return resvgInit;
});

/** The D1 services of the data layer on the binding (as `ScanServices.databaseLayer`). */
const databaseLayer = (bindings: RenderBindings) =>
  Layer.mergeAll(SqlBatch.d1, SecureRandom.layerWebCrypto).pipe(
    Layer.provideMerge(SQL.D1Layer(bindings.storage.database)),
  );

let cachedOgFonts: ReadonlyArray<Uint8Array> | undefined;
const loadOgFonts: Effect.Effect<ReadonlyArray<Uint8Array>> = Effect.flatMap(resvgReady, () =>
  Effect.sync(() => {
    cachedOgFonts ??= ogFontBytes();
    return cachedOgFonts;
  }),
);

/** The fonts of the OG card, decoded and initialized once on first render. */
export const ogFontsLayer: Layer.Layer<OgFonts> = Layer.succeed(OgFonts, {
  load: loadOgFonts,
});

/** The services of the report steps and of the rendering routes. */
export const renderServicesLayer = (
  bindings: RenderBindings,
  settings: ReportSettings,
): ReturnType<typeof makeRenderServices> => makeRenderServices(bindings, settings);

const makeRenderServices = (bindings: RenderBindings, settings: ReportSettings) =>
  Layer.mergeAll(
    renderBucketLayer(bindings),
    pdfPrinterLayer(bindings),
    renderSlotsLayer(bindings, settings),
    ogLocksLayer(bindings),
    Layer.succeed(DownloadSecrets, bindings.secrets),
    pipelineServicesLayer(bindings.storage),
    Leads.layer.pipe(Layer.provide(databaseLayer(bindings))),
  ).pipe(Layer.provideMerge(Layer.succeed(ReportConfig, settings)));

/**
 * The services of `printPdfOnce` alone: the render bucket, the printer and
 * the render gate, and the random holder ids. The PDF export of a site audit needs no other render service.
 */
export const pdfServicesLayer = (
  bindings: RenderBindings,
  settings: ReportSettings,
): ReturnType<typeof makePdfServices> => makePdfServices(bindings, settings);

const makePdfServices = (bindings: RenderBindings, settings: ReportSettings) =>
  Layer.mergeAll(
    renderBucketLayer(bindings),
    pdfPrinterLayer(bindings),
    renderSlotsLayer(bindings, settings),
    SecureRandom.layerWebCrypto,
  ).pipe(Layer.provideMerge(Layer.succeed(ReportConfig, settings)));

/** The report workflow on the Worker. */
export const reportWorkflowLive = (
  settings: ReportSettings,
): ReturnType<typeof makeReportWorkflow> => makeReportWorkflow(settings);

const makeReportWorkflow = (settings: ReportSettings) =>
  Workflows.layer(
    ReportWorkflow,
    Effect.gen(function* () {
      const services = renderServicesLayer(yield* bindRendering, settings);
      const outbox = reportMailerLayer(yield* LeadMailOutbox);
      return (payload: { readonly requestId: string; readonly attempt?: number | undefined }) =>
        reportPipeline(payload).pipe(Effect.provide(Layer.merge(services, outbox)));
    }),
  );

/** The workflow client. The verify flow of the leads unit starts a render through it. */
export const bindReportWorkflow = Workflows.RunWorkflow(ReportWorkflow);
