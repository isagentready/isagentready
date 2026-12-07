/**
 * The internal endpoints of the site audit pages. The web app calls them
 * through its service binding; they are not part of the public contract.
 *
 * Every order endpoint takes the token of the visitor in the
 * `x-site-audit-token` header: the owner token of the browser, or the
 * private access link of the order. The domain function proves the owner
 * in the same D1 statement that reads the order. A missing order, a
 * malformed id and a wrong token give the same `404` with the same body, so
 * an answer never shows that an order exists.
 *
 * | Endpoint | Limit per client address and hour |
 * | --- | --- |
 * | `POST /internal/web/site-audits/checkout` | 20 (`audit-checkout`) |
 * | `POST /internal/web/site-audits/access` | 100 (`audit-access`) |
 */
import type { SiteAudits } from "@isagentready/db/SiteAudits";
import {
  accessToken,
  available,
  createCheckout,
  type DestinationCheck,
  getOrder,
  plans,
  redeemAccessToken,
  requestRecheck,
  resumeCheckout,
  retryRun,
} from "@isagentready/site-audits/orders";
import { toHtml, toJson, toMarkdown } from "@isagentready/site-audits/report";
import type { SiteAuditSettings } from "@isagentready/site-audits/settings";
import type { StripeCheckout } from "@isagentready/site-audits/stripe";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Str from "effect/String";
import { ParsedBody } from "../http/frame/body.ts";
import { clientIp } from "../http/frame/frame.ts";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import { printPdfOnce } from "../rendering/printOnce.ts";
import type { PdfPrinter, RenderBucket, RenderSlots } from "../rendering/services.ts";
import { AuditReports } from "@isagentready/site-audits/report-storage";
import { orderView, type ReportsByRun, runsToRead } from "./view.ts";
import { AuditWorkflows } from "./webhook.ts";
import { AuditAdmission, AuditPipelineConfig, auditAdmissionPolicy } from "./workflow.ts";

/** The header of the token of the visitor. */
const TOKEN_HEADER = "x-site-audit-token";

/** The hourly limits of the endpoints that spend a unit. */
const siteAuditLimits = { checkout: 20, access: 100 } as const;

type Services =
  | SiteAudits
  | SiteAuditSettings
  | StripeCheckout
  | DestinationCheck
  | AuditReports
  | AuditWorkflows
  | AuditAdmission
  | RequestQuota
  | RenderBucket
  | PdfPrinter
  | RenderSlots
  | SecureRandom.SecureRandom;

const noStore = { "cache-control": "private, no-store" };

const json = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: noStore });

const notFound = json(404, { error: "not_found" });

const tokenOf = Effect.map(
  HttpServerRequest.HttpServerRequest,
  (request) => request.headers[TOKEN_HEADER] ?? "",
);

const orderId = Effect.map(HttpRouter.params, (params) => params["id"] ?? "");

const stringParam = (params: Readonly<Record<string, unknown>>, key: string): string => {
  const value = params[key];
  return typeof value === "string" ? value : "";
};

/** Spends one unit of an hourly bucket of the client address. `Some` is the `429` answer. */
const limited = (bucket: string, limit: number) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const hit = yield* (yield* RequestQuota).hit(`${bucket}:${clientIp(request)}`, limit);
    return hit._tag === "Denied"
      ? Option.some(
          HttpServerResponse.jsonUnsafe(
            { error: "rate_limited", retry_after: hit.retryAfterSeconds },
            {
              status: 429,
              headers: { ...noStore, "retry-after": String(hit.retryAfterSeconds) },
            },
          ),
        )
      : Option.none();
  });

const offer = Effect.gen(function* () {
  return json(200, { available: yield* available, plans: yield* plans });
});

const checkout = Effect.gen(function* () {
  const denied = yield* limited("audit-checkout", siteAuditLimits.checkout);
  if (Option.isSome(denied)) {
    return denied.value;
  }
  const { params } = yield* ParsedBody;
  const started = yield* Effect.result(
    createCheckout({
      url: stringParam(params, "url"),
      plan: stringParam(params, "plan"),
      locale: stringParam(params, "locale"),
      ownerToken: yield* tokenOf,
    }),
  );
  if (started._tag === "Success") {
    return json(200, { checkoutUrl: started.success.checkoutUrl });
  }
  switch (started.failure._tag) {
    case "@isagentready/site-audits/AuditsUnavailable":
      return json(503, { error: "unavailable" });
    case "@isagentready/db/DatabaseError":
    case "@isagentready/db/LimitExceeded":
      return yield* started.failure;
    default:
      return json(422, { error: "checkout_failed" });
  }
});

const access = Effect.gen(function* () {
  const denied = yield* limited("audit-access", siteAuditLimits.access);
  if (Option.isSome(denied)) {
    return denied.value;
  }
  const { params } = yield* ParsedBody;
  return yield* redeemAccessToken(stringParam(params, "token")).pipe(
    Effect.map((redeemed) => json(200, redeemed)),
    Effect.catchTag("@isagentready/site-audits/InvalidAccessToken", () => Effect.succeed(notFound)),
  );
});

const bySequence = Order.mapInput(
  Order.Number,
  (run: { readonly sequence: number }) => run.sequence,
);

/** The place in the audit queue of the latest run, when it waits there. */
const queuePlaceOf = (
  runs: ReadonlyArray<{ readonly id: string; readonly sequence: number; readonly status: string }>,
) =>
  Effect.gen(function* () {
    const latest = Arr.last(Arr.sort(runs, bySequence));
    if (Option.isNone(latest) || latest.value.status !== "queued") {
      return null;
    }
    const { staleMs } = auditAdmissionPolicy(yield* AuditPipelineConfig);
    return yield* (yield* AuditAdmission).place(latest.value.id, staleMs);
  });

/** The order view, with the reports that it shows. `reports: false` reads no report. */
const view = (withReports: boolean) =>
  Effect.gen(function* () {
    const found = yield* getOrder(yield* orderId, yield* tokenOf);
    const reports = yield* AuditReports;
    const entries = withReports
      ? yield* Effect.forEach(runsToRead(found), (run) =>
          Effect.map(reports.read(run.id, run.generation), (report) =>
            Option.map(report, (value) => [run.id, value] as const),
          ),
        )
      : [];
    const byRun: ReportsByRun = new Map(Arr.getSomes(entries));
    const place = yield* queuePlaceOf(found.runs);
    return json(200, orderView(found, byRun, yield* Clock.currentTimeMillis, place));
  }).pipe(
    Effect.catchTag("@isagentready/site-audits/OrderNotFound", () => Effect.succeed(notFound)),
  );

/** A recheck or a retry: the run to start, or the reason of the refusal. */
const runAction = (action: typeof requestRecheck | typeof retryRun) =>
  Effect.gen(function* () {
    const run = yield* action(yield* orderId, yield* tokenOf);
    yield* (yield* AuditWorkflows).start(run);
    return json(200, { started: true });
  }).pipe(
    Effect.catchTags({
      "@isagentready/site-audits/OrderNotFound": () => Effect.succeed(notFound),
      "@isagentready/site-audits/RecheckRefused": (error) =>
        Effect.succeed(json(409, { error: error.reason })),
      "@isagentready/site-audits/RetryRefused": (error) =>
        Effect.succeed(json(409, { error: error.reason })),
    }),
  );

const resume = Effect.gen(function* () {
  return json(200, { checkoutUrl: yield* resumeCheckout(yield* orderId, yield* tokenOf) });
}).pipe(
  Effect.catchTags({
    "@isagentready/site-audits/OrderNotFound": () => Effect.succeed(notFound),
    "@isagentready/site-audits/OrderNotPending": () =>
      Effect.succeed(json(409, { error: "checkout_unavailable" })),
    "@isagentready/site-audits/CheckoutUnavailable": () =>
      Effect.succeed(json(409, { error: "checkout_unavailable" })),
  }),
);

const accessLink = Effect.gen(function* () {
  return json(200, { token: yield* accessToken(yield* orderId, yield* tokenOf) });
}).pipe(Effect.catchTag("@isagentready/site-audits/OrderNotFound", () => Effect.succeed(notFound)));

/** The media type and the body of each text export. `pdf` prints the HTML export. */
const exportTypes = {
  json: "application/json",
  md: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
} as const;

const isExportFormat = (format: string): format is keyof typeof exportTypes =>
  format === "json" || format === "md" || format === "html";

/** The headers of each export: a private download that a browser does not sniff. */
const exportHeaders = (orderId: string, extension: string) => ({
  ...noStore,
  "content-disposition": `attachment; filename="site-audit-${orderId}.${extension}"`,
  "x-content-type-options": "nosniff",
});

/**
 * The printer of the reports has no page margin: the scan report draws its own
 * edges. The audit report is the HTML export, so it gets the margin of a
 * Chrome print, as `Rendering.print_to_pdf/2` printed it in Phoenix (0.4 in).
 */
const printableHtml = (html: string): string =>
  Str.replace(html, "</head>", "<style>@page { margin: 0.4in; }</style></head>");

/**
 * The PDF of a report: the HTML export, printed one time for each run
 * generation and kept in R2. A full render gate answers 503 with the wait
 * time; a failed print answers 503 without it, as Phoenix did.
 */
const pdfExport = (
  orderId: string,
  run: { readonly id: string; readonly generation: number },
  html: string,
) =>
  printPdfOnce({
    key: `site-audits/${run.id}/${run.generation}.pdf`,
    html: printableHtml(html),
  }).pipe(
    Effect.map((pdf) =>
      HttpServerResponse.uint8Array(pdf, {
        status: 200,
        contentType: "application/pdf",
        headers: exportHeaders(orderId, "pdf"),
      }),
    ),
    Effect.catchTags({
      "@isagentready/api/RenderBusy": (busy) =>
        Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            { error: "pdf_busy" },
            {
              status: 503,
              headers: { ...noStore, "retry-after": String(busy.retryAfterSeconds) },
            },
          ),
        ),
      "@isagentready/api/RenderFailed": () =>
        Effect.succeed(json(503, { error: "pdf_unavailable" })),
      "@isagentready/api/RenderStorageFailed": () =>
        Effect.succeed(json(503, { error: "pdf_unavailable" })),
    }),
  );

/**
 * An export of the latest completed report. The printable report gets a
 * policy that allows no script and no request, in case a browser opens it
 * in place of the download.
 */
const exportReport = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const format = params["format"] ?? "";
  const found = yield* getOrder(yield* orderId, yield* tokenOf);
  const completed = Arr.last(
    Arr.sort(
      Arr.filter(found.runs, (run) => run.status === "completed"),
      bySequence,
    ),
  );
  if (Option.isNone(completed)) {
    return notFound;
  }
  if (format !== "pdf" && !isExportFormat(format)) {
    return notFound;
  }
  const report = yield* (yield* AuditReports).read(completed.value.id, completed.value.generation);
  if (Option.isNone(report)) {
    return notFound;
  }
  if (format === "pdf") {
    return yield* pdfExport(found.order.id, completed.value, toHtml(report.value));
  }
  const body =
    format === "json"
      ? yield* toJson(report.value)
      : format === "md"
        ? toMarkdown(report.value)
        : toHtml(report.value);
  return HttpServerResponse.text(body, {
    status: 200,
    contentType: exportTypes[format],
    headers: {
      ...exportHeaders(found.order.id, format),
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'",
    },
  });
}).pipe(Effect.catchTag("@isagentready/site-audits/OrderNotFound", () => Effect.succeed(notFound)));

/** The routes of the site audit pages, with the services of each request. */
export const siteAuditRoutes = <R>(
  services: Layer.Layer<Services, never, R>,
): Layer.Layer<
  never,
  never,
  | HttpRouter.HttpRouter
  | HttpRouter.Request<"Requires", ParsedBody>
  | HttpRouter.Request.From<"Requires", Exclude<R, HttpRouter.Provided>>
> => {
  const route = <E>(
    method: "GET" | "POST",
    path: `/${string}`,
    handler: Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      E,
      | Services
      | ParsedBody
      | HttpServerRequest.HttpServerRequest
      | HttpRouter.RouteContext
      | HttpServerRequest.ParsedSearchParams
    >,
  ) =>
    HttpRouter.add(
      method,
      `/internal/web/site-audits${path}`,
      handler.pipe(Effect.provide(services), Effect.orDie),
    );
  return Layer.mergeAll(
    route("GET", "/offer", offer),
    route("POST", "/checkout", checkout),
    route("POST", "/access", access),
    route("GET", "/orders/:id", view(true)),
    route("GET", "/orders/:id/state", view(false)),
    route("POST", "/orders/:id/recheck", runAction(requestRecheck)),
    route("POST", "/orders/:id/retry", runAction(retryRun)),
    route("POST", "/orders/:id/resume", resume),
    route("POST", "/orders/:id/access-link", accessLink),
    route("GET", "/orders/:id/export/:format", exportReport),
  );
};
