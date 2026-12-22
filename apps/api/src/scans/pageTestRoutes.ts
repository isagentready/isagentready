/**
 * The page scan routes of a test lane. No public endpoint starts or reads a
 * page scan yet, so the stack lane uses these. `workerRoutes` adds them only
 * when `TestRoutes.seedScans` is true, and they answer 404 while page scans are off.
 */
import { PageScanning } from "@isagentready/db/PageScanning";
import { PageScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ParsedBody } from "../http/frame/body.ts";
import { issueCancelToken } from "./cancel.ts";
import type { InitiationSettings } from "./initiation.ts";
import { PageScansEnabled } from "./kind.ts";
import { initiatePageScan } from "./pageInitiation.ts";

const PageScanRequest = Schema.Struct({ url: Schema.String });
const PageScanPath = Schema.Struct({ id: Schema.String });

const NOT_FOUND = HttpServerResponse.empty({ status: 404 });

const whenEnabled = <E, R>(
  answer: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
  Effect.flatMap(PageScansEnabled, (enabled) =>
    enabled ? Effect.orDie(answer) : Effect.succeed(NOT_FOUND),
  );

const startPageScan = (settings: InitiationSettings) =>
  Effect.gen(function* () {
    const body = yield* ParsedBody;
    const { url } = yield* Schema.decodeUnknownEffect(PageScanRequest)(body.params);
    const { scan, state } = yield* initiatePageScan(
      url,
      { kind: "ip", ip: "192.0.2.44" },
      settings,
    );
    const token = state === "created" ? yield* issueCancelToken(scan.id) : Option.none();
    return yield* HttpServerResponse.json({
      id: scan.id,
      state,
      cancel_token: Option.getOrNull(token),
    });
  });

/** The row of a page scan, and its document when it has one. */
const readPageScan = Effect.gen(function* () {
  const { id } = yield* HttpRouter.schemaPathParams(PageScanPath);
  const scan = yield* (yield* PageScanning).getScan(id);
  if (Option.isNone(scan)) {
    return NOT_FOUND;
  }
  const { document_sha256: sha256, ...row } = scan.value;
  const store = yield* PageScanDocumentStore;
  return yield* HttpServerResponse.json({
    ...row,
    document: sha256 === null ? null : yield* store.get(id, sha256),
  });
});

export const pageScanTestRoutes = (settings: InitiationSettings): ReturnType<typeof makeRoutes> =>
  makeRoutes(settings);

const makeRoutes = (settings: InitiationSettings) =>
  Layer.mergeAll(
    HttpRouter.add("POST", "/internal/test/page-scans", whenEnabled(startPageScan(settings))),
    HttpRouter.add("GET", "/internal/test/page-scans/:id", whenEnabled(readPageScan)),
  );
