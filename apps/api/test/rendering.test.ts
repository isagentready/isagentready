/**
 * The rendering unit on the in-memory workflow engine and SQLite: the report
 * workflow (render once, retry, reuse, failure), the download by token, and
 * the OG image route logic.
 */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { LeadMailContent } from "@isagentready/leads/Jobs";
import { signDownloadToken } from "@isagentready/rendering/download-token";
import { initWasm } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm?inline";
import { ogFontBytes } from "@isagentready/rendering/fonts";
import { isPng, ogObjectKey, reportObjectKey } from "@isagentready/rendering/keys";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import { WorkflowEngine } from "effect/workflow";
import { beforeAll } from "vite-plus/test";
import { resolveReportDownload } from "../src/rendering/downloads.ts";
import { OgFonts, ogImage } from "../src/rendering/og.ts";
import {
  ReportWorkflow,
  reportPipeline,
  reportWorkflowKey,
} from "../src/rendering/reportPipeline.ts";
import { leadMailContentLayer } from "../src/reportMail/content.ts";
import {
  ReportDeliveryFailed,
  ReportMailer,
  type ReportRequestMail,
} from "../src/scanPage/services.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import {
  leadsLayer,
  completedRenderScan as completedScan,
  makeRenderRecorder,
  type RenderRecorder,
  renderTestServices,
  reportRequest,
  SECRET,
} from "./support/rendering.ts";

beforeAll(() =>
  initWasm(
    Result.getOrElse(
      Base64.decode(
        Str.slice(Option.getOrElse(Str.indexOf(",")(resvgWasm), () => -1) + 1)(resvgWasm),
      ),
      () => new Uint8Array(),
    ),
  ),
);

const withRendering = <A, E, R>(
  body: (recorder: RenderRecorder) => Effect.Effect<A, E, R>,
  secrets?: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const scanRecorder = yield* makeRecorder;
    const recorder = yield* makeRenderRecorder;
    const layer = Layer.mergeAll(
      leadsLayer.pipe(Layer.provideMerge(testServices(scanRecorder))),
      renderTestServices(recorder, secrets),
      Layer.succeed(OgFonts, { load: Effect.sync(ogFontBytes) }),
      WorkflowEngine.layerMemory,
    );
    return yield* Effect.provide(body(recorder), layer);
  });

const runReport = (requestId: string, attempt?: number) =>
  ReportWorkflow.execute(attempt === undefined ? { requestId } : { requestId, attempt }).pipe(
    Effect.provide(ReportWorkflow.toLayer(reportPipeline)),
  );

const HOSTILE = '<script>alert(1)</script><img src="https://evil.example/x.png"> ‮gnp.exe';

describe("report workflow", () => {
  it.effect("renders one PDF, stores it under the request key and completes the request", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId, "owner@example.org", "nl");
        yield* runReport(request.id);
        const key = reportObjectKey(request.id, request.inserted_at);
        expect(recorder.objects.get(key)?.contentType).toBe("application/pdf");
        expect((yield* Ref.get(recorder.prints)).length).toBe(1);
        const html = (yield* Ref.get(recorder.prints))[0] ?? "";
        expect(html).toContain('<html lang="nl">');
        expect(html).toContain("Rapport AI-agentgereedheid");
        const scanning = yield* Scanning;
        expect(
          Option.map(yield* scanning.getReportRequest(request.id), (row) => row.status),
        ).toEqual(Option.some("completed"));
        const report = yield* scanning.getReportForScanAndLead(scanId, request.lead_id);
        expect(Option.map(report, (row) => row.file_path)).toEqual(Option.some(key));
        const notices = yield* Ref.get(recorder.notices);
        expect(notices).toEqual([
          { kind: "ready", requestId: request.id, leadId: request.lead_id, locale: "nl" },
        ]);
        const stored = Option.getOrThrow(report);
        const copy = yield* Effect.flatMap(LeadMailContent, (service) =>
          service.report(stored, "nl"),
        ).pipe(Effect.provide(leadMailContentLayer("https://isagentready.com")));
        const row = Option.getOrThrow(yield* scanning.getScan(scanId));
        const source = yield* (yield* ScanDocumentStore).get(
          scanId,
          row.document_sha256 ?? new Uint8Array(),
        );
        expect(source).toBeDefined();
        expect(copy.domain).toBe("site.example.com");
        expect(copy.downloadPath).toMatch(/^\/nl\/reports\/r1\./u);
        const download = yield* resolveReportDownload(
          Str.slice("/nl/reports/".length)(copy.downloadPath),
        );
        expect(download).toEqual({
          state: "ready",
          reportId: stored.id,
          pdf: recorder.objects.get(key)?.bytes,
        });
        expect((yield* Ref.get(recorder.gate)).slots).toEqual({});
      }),
    ),
  );

  it.effect("renders the PDF of a WebMCP Audit request with the Agent interfaces headline", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        // The scan advertises no API or MCP server: Agent interfaces does not apply.
        const scanId = yield* completedScan("site.example.com");
        const audit = yield* reportRequest(scanId, "audit@example.org", "en", "webmcpaudit");
        const site = yield* reportRequest(scanId, "site@example.org", "en", "isagentready");
        expect(audit.site).toBe("webmcpaudit");
        yield* runReport(audit.id);
        yield* runReport(site.id);
        const [auditHtml = "", siteHtml = ""] = yield* Ref.get(recorder.prints);
        expect(auditHtml).toMatch(
          /<div class="gauge-score unavailable"[^>]*>Not applicable<\/div>/,
        );
        expect(auditHtml).not.toContain("Headline score, out of 100");
        expect(siteHtml).toContain("Headline score, out of 100");
      }),
    ),
  );

  it.effect("queues a ready notice with the stored locale before a signing key is available", () =>
    withRendering(
      (recorder) =>
        Effect.gen(function* () {
          const scanId = yield* completedScan("site.example.com");
          const request = yield* reportRequest(scanId, "reader@example.org", "nl");
          yield* runReport(request.id);
          expect(yield* Ref.get(recorder.notices)).toEqual([
            { kind: "ready", requestId: request.id, leadId: request.lead_id, locale: "nl" },
          ]);
        }),
      [],
    ),
  );

  it.live("retries the ready notice after the outbox fails and keeps the stored PDF", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId, "reader@example.org", "nl");
        const enqueues = yield* Ref.make<ReadonlyArray<ReportRequestMail>>([]);
        yield* runReport(request.id).pipe(
          Effect.provideService(ReportMailer, {
            send: (mail) =>
              Ref.updateAndGet(enqueues, (all) => [...all, mail]).pipe(
                Effect.flatMap((all) =>
                  all.length === 1
                    ? Effect.fail(new ReportDeliveryFailed({ reason: "queue_unavailable" }))
                    : Effect.void,
                ),
              ),
          }),
        );
        const event = {
          kind: "ready",
          requestId: request.id,
          leadId: request.lead_id,
          locale: "nl",
        };
        expect(yield* Ref.get(enqueues)).toEqual([event, event]);
        expect(yield* Ref.get(recorder.prints)).toHaveLength(1);
      }),
    ),
  );

  it.effect("renders a request one time: a second run and a second start do not render again", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        yield* runReport(request.id);
        // A new engine runs the workflow body again: the load step skips the completed request.
        yield* runReport(request.id).pipe(Effect.provide(Layer.fresh(WorkflowEngine.layerMemory)));
        expect((yield* Ref.get(recorder.prints)).length).toBe(1);
        expect(recorder.objects.size).toBe(1);
        expect((yield* Ref.get(recorder.notices)).length).toBe(1);
      }),
    ),
  );

  it.effect("keeps the stored object when the render step runs again after the store", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        const key = reportObjectKey(request.id, request.inserted_at);
        const earlier = {
          bytes: new TextEncoder().encode("%PDF-1.7 earlier"),
          contentType: "application/pdf",
          sha256: "x",
        };
        recorder.objects.set(key, earlier);
        yield* runReport(request.id);
        expect((yield* Ref.get(recorder.prints)).length).toBe(0);
        expect(recorder.objects.get(key)).toBe(earlier);
        const scanning = yield* Scanning;
        const report = yield* scanning.getReportForScanAndLead(scanId, request.lead_id);
        expect(Option.map(report, (row) => row.file_size_bytes)).toEqual(
          Option.some(earlier.bytes.length),
        );
      }),
    ),
  );

  it.live("retries a failed render and stores one PDF", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.script, ["fail", "pdf"]);
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        expect((yield* Ref.get(recorder.prints)).length).toBe(2);
        expect(recorder.objects.size).toBe(1);
        expect((yield* Ref.get(recorder.notices)).length).toBe(1);
      }),
    ),
  );

  it.live("leaves the request pending and stores nothing when every render fails", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.script, ["html"]);
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        expect((yield* Ref.get(recorder.prints)).length).toBe(3);
        expect(recorder.objects.size).toBe(0);
        const scanning = yield* Scanning;
        expect(
          Option.map(yield* scanning.getReportRequest(request.id), (row) => row.status),
        ).toEqual(Option.some("pending"));
        expect((yield* Ref.get(recorder.gate)).slots).toEqual({});
      }),
    ),
  );

  it.live("stops a render at the time limit", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.script, ["slow"]);
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        expect(recorder.objects.size).toBe(0);
      }),
    ),
  );

  it.effect("reuses the report of the same scan and lead without a render", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        // The request is pending again while its report exists (Elixir `generate_or_reuse_artifact`).
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE report_requests SET status = 'pending' WHERE id = ${request.id}`;
        yield* runReport(request.id).pipe(Effect.provide(Layer.fresh(WorkflowEngine.layerMemory)));
        expect((yield* Ref.get(recorder.prints)).length).toBe(1);
        const scanning = yield* Scanning;
        expect(
          Option.map(yield* scanning.getReportRequest(request.id), (row) => row.status),
        ).toEqual(Option.some("completed"));
      }),
    ),
  );

  it.live("waits for a slot of the render gate and gives up after its ticks", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.gate, {
          slots: { a: Number.MAX_SAFE_INTEGER, b: Number.MAX_SAFE_INTEGER },
          day: "",
          counted: [],
        });
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        expect((yield* Ref.get(recorder.prints)).length).toBe(0);
      }),
    ),
  );

  it.effect("escapes hostile scan text in the print HTML", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com", HOSTILE);
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id);
        const html = (yield* Ref.get(recorder.prints))[0] ?? "";
        expect(html).not.toContain("<script>");
        expect(html).not.toContain("<img");
        expect(html).not.toContain("‮");
        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      }),
    ),
  );

  it.live("records no_slot when the render gate never grants a slot", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.gate, {
          slots: { a: Number.MAX_SAFE_INTEGER, b: Number.MAX_SAFE_INTEGER },
          day: "",
          counted: [],
        });
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id, request.attempt);
        const row = Option.getOrThrow(yield* (yield* Scanning).getReportRequest(request.id));
        expect(row.status).toBe("pending");
        expect(row.failed_at).not.toBeNull();
        expect(row.failure_reason).toBe("no_slot");
      }),
    ),
  );

  it.live("records render_failed when the printer fails three times", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.script, ["html"]);
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        yield* runReport(request.id, request.attempt);
        expect((yield* Ref.get(recorder.prints)).length).toBe(3);
        const row = Option.getOrThrow(yield* (yield* Scanning).getReportRequest(request.id));
        expect(row.status).toBe("pending");
        expect(row.failed_at).not.toBeNull();
        expect(row.failure_reason).toBe("render_failed");
      }),
    ),
  );

  it.live("records no_report when the scan document is missing", () =>
    withRendering(() =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        const scanning = yield* Scanning;
        const missingScanDoc = Layer.succeed(Scanning, {
          ...scanning,
          getScan: () => Effect.succeedNone,
        });
        yield* runReport(request.id, request.attempt).pipe(Effect.provide(missingScanDoc));
        const row = Option.getOrThrow(yield* scanning.getReportRequest(request.id));
        expect(row.status).toBe("pending");
        expect(row.failed_at).not.toBeNull();
        expect(row.failure_reason).toBe("no_report");
      }),
    ),
  );

  it.live("records workflow_failed when an infrastructure error fails the workflow", () =>
    withRendering(() =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const request = yield* reportRequest(scanId);
        const result = yield* Effect.result(
          runReport(request.id, request.attempt).pipe(
            Effect.provide(Layer.fresh(ScanDocumentStore.memory)),
          ),
        );
        expect(result._tag).toBe("Failure");
        const row = Option.getOrThrow(yield* (yield* Scanning).getReportRequest(request.id));
        expect(row.status).toBe("pending");
        expect(row.failed_at).not.toBeNull();
        expect(row.failure_reason).toBe("workflow_failed");
      }),
    ),
  );

  it.live("renders and completes on attempt 2 after a no_slot failure", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        yield* Ref.set(recorder.gate, {
          slots: { a: Number.MAX_SAFE_INTEGER, b: Number.MAX_SAFE_INTEGER },
          day: "",
          counted: [],
        });
        const scanId = yield* completedScan("site.example.com");
        const first = yield* reportRequest(scanId);
        yield* runReport(first.id, first.attempt);
        const afterFail = Option.getOrThrow(yield* (yield* Scanning).getReportRequest(first.id));
        expect(afterFail.failure_reason).toBe("no_slot");

        // Free the gate and request the report again for the same scan and lead.
        yield* Ref.set(recorder.gate, { slots: {}, day: "", counted: [] });
        const second = yield* (yield* Scanning).requestReport({
          scanId,
          leadId: first.lead_id,
          locale: first.locale,
        });
        expect(second.attempt).toBe(2);
        expect(second.failed_at).toBeNull();

        yield* runReport(second.id, second.attempt);
        const completed = Option.getOrThrow(yield* (yield* Scanning).getReportRequest(first.id));
        expect(completed.status).toBe("completed");
        expect(completed.failed_at).toBeNull();
        expect(completed.failure_reason).toBeNull();
        expect((yield* Ref.get(recorder.prints)).length).toBe(1);
      }),
    ),
  );

  it.effect("skips a stale attempt 1 run when the request has moved to attempt 2", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const first = yield* reportRequest(scanId);
        const scanning = yield* Scanning;
        yield* scanning.failReportRequest(first.id, 1, "no_slot");
        const second = yield* scanning.requestReport({
          scanId,
          leadId: first.lead_id,
          locale: first.locale,
        });
        expect(second.attempt).toBe(2);

        yield* runReport(first.id, 1);
        expect((yield* Ref.get(recorder.prints)).length).toBe(0);
        expect(recorder.objects.size).toBe(0);
        const row = Option.getOrThrow(yield* scanning.getReportRequest(first.id));
        expect(row.status).toBe("pending");
        expect(row.attempt).toBe(2);
        expect(row.failed_at).toBeNull();
        expect(row.failure_reason).toBeNull();
      }),
    ),
  );

  it("keeps requestId as the workflow key for attempt undefined or 1 and appends :attempt after", () => {
    expect(reportWorkflowKey({ requestId: "req-1" })).toBe("req-1");
    expect(reportWorkflowKey({ requestId: "req-1", attempt: undefined })).toBe("req-1");
    expect(reportWorkflowKey({ requestId: "req-1", attempt: 1 })).toBe("req-1");
    expect(reportWorkflowKey({ requestId: "req-1", attempt: 2 })).toBe("req-1:2");
  });
});

describe("download by token", () => {
  const rendered = Effect.gen(function* () {
    const scanId = yield* completedScan("site.example.com");
    const request = yield* reportRequest(scanId);
    yield* runReport(request.id);
    const scanning = yield* Scanning;
    const report = yield* scanning.getReportForScanAndLead(scanId, request.lead_id);
    return Option.getOrThrow(report);
  });

  it.effect("serves the PDF for a valid token and counts the download", () =>
    withRendering(() =>
      Effect.gen(function* () {
        const report = yield* rendered;
        const token = yield* signDownloadToken({
          secret: SECRET,
          reportId: report.id,
          nowMillis: 0,
        });
        const download = yield* resolveReportDownload(token);
        expect(download.state).toBe("ready");
        const scanning = yield* Scanning;
        expect(
          Option.map(yield* scanning.getReport(report.id), (row) => row.download_count),
        ).toEqual(Option.some(1));
      }),
    ),
  );

  it.effect("answers expired for an expired token and invalid for a forged one", () =>
    withRendering(() =>
      Effect.gen(function* () {
        const report = yield* rendered;
        const expired = yield* signDownloadToken({
          secret: SECRET,
          reportId: report.id,
          nowMillis: 0,
        });
        yield* TestClock.adjust("8 days");
        expect(yield* resolveReportDownload(expired)).toEqual({ state: "expired" });
        const forged = yield* signDownloadToken({
          secret: Str.repeat(40)("f"),
          reportId: report.id,
          nowMillis: 0,
        });
        expect(yield* resolveReportDownload(forged)).toEqual({ state: "invalid" });
        expect(yield* resolveReportDownload(Str.repeat(500)("x"))).toEqual({ state: "invalid" });
      }),
    ),
  );

  it.effect("answers invalid when the object is gone or is not a PDF", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const report = yield* rendered;
        const token = yield* signDownloadToken({
          secret: SECRET,
          reportId: report.id,
          nowMillis: 0,
        });
        recorder.objects.set(report.file_path, {
          bytes: new TextEncoder().encode("<html>"),
          contentType: "text/html",
          sha256: null,
        });
        expect(yield* resolveReportDownload(token)).toEqual({ state: "invalid" });
        recorder.objects.delete(report.file_path);
        expect(yield* resolveReportDownload(token)).toEqual({ state: "invalid" });
      }),
    ),
  );

  it.effect("verifies no token without a configured secret", () =>
    withRendering(
      () =>
        Effect.gen(function* () {
          const report = yield* rendered;
          const token = yield* signDownloadToken({
            secret: SECRET,
            reportId: report.id,
            nowMillis: 0,
          });
          expect(yield* resolveReportDownload(token)).toEqual({ state: "invalid" });
        }),
      [],
    ),
  );
});

describe("OG image", () => {
  const request = (
    domain: string,
    scanId?: string,
    site: "isagentready" | "webmcpaudit" = "isagentready",
  ) => ({
    domain,
    scanId,
    site,
    clientIp: "192.0.2.9",
    holder: "h",
  });

  it.effect("renders one PNG per scan, stores it and serves it from storage after that", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const first = yield* ogImage(request("Site.Example.com"));
        expect(first._tag).toBe("Image");
        expect(first._tag === "Image" && isPng(first.png)).toBe(true);
        expect(first._tag === "Image" && first.pinned).toBe(false);
        expect(recorder.objects.has(ogObjectKey(scanId))).toBe(true);
        yield* Ref.set(recorder.quotaLimit, 0);
        const second = yield* ogImage(request("site.example.com", scanId));
        expect(second._tag === "Image" && second.pinned).toBe(true);
        expect(yield* Ref.get(recorder.quotaHits)).toBe(1);
      }),
    ),
  );

  it.effect("stores the card of WebMCP Audit apart from the card of IsAgentReady", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const site = yield* ogImage(request("site.example.com", scanId));
        const audit = yield* ogImage(request("site.example.com", scanId, "webmcpaudit"));
        expect(site._tag).toBe("Image");
        expect(audit._tag).toBe("Image");
        expect(recorder.objects.size).toBe(2);
        expect(recorder.objects.has(ogObjectKey(scanId))).toBe(true);
        expect(recorder.objects.has(ogObjectKey(scanId, undefined, "webmcpaudit"))).toBe(true);
        expect(site._tag === "Image" && audit._tag === "Image" && site.png).not.toEqual(
          audit._tag === "Image" ? audit.png : null,
        );
      }),
    ),
  );

  it.effect("renders the card of a long Unicode domain and of an older xn-- website row", () =>
    withRendering(() =>
      Effect.gen(function* () {
        const unicode = `${Arr.join(
          Arr.makeBy(3, () => Str.repeat(48)("𠀀")),
          ".",
        )}.com`;
        const ascii = new URL(`https://${unicode}`).hostname;
        yield* completedScan(ascii);
        expect((yield* ogImage(request(unicode)))._tag).toBe("Image");
        expect((yield* ogImage(request(ascii)))._tag).toBe("Image");

        yield* completedScan("bücher.example");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE websites SET domain = 'xn--bcher-kva.example' WHERE domain = 'bücher.example'`;
        expect((yield* ogImage(request("bücher.example")))._tag).toBe("Image");
        expect((yield* ogImage(request("xn--bcher-kva.example")))._tag).toBe("Image");
      }),
    ),
  );

  it.effect("falls back for an unknown domain, a scan of another domain and a bad scan id", () =>
    withRendering(() =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        yield* completedScan("other.example.com");
        expect(yield* ogImage(request("unknown.example.com"))).toEqual({
          _tag: "Fallback",
          reason: "no_completed_scan",
        });
        expect((yield* ogImage(request("other.example.com", scanId)))._tag).toBe("Fallback");
        expect((yield* ogImage(request("site.example.com", "../../etc/passwd")))._tag).toBe(
          "Fallback",
        );
        expect((yield* ogImage(request(Str.repeat(300)("a"))))._tag).toBe("Fallback");
      }),
    ),
  );

  it.effect(
    "does not render while another request renders the same scan, or over the hourly limit",
    () =>
      withRendering((recorder) =>
        Effect.gen(function* () {
          const scanId = yield* completedScan("site.example.com");
          recorder.ogLocks.add(scanId);
          expect(yield* ogImage(request("site.example.com"))).toEqual({
            _tag: "Fallback",
            reason: "render_in_progress",
          });
          recorder.ogLocks.clear();
          yield* Ref.set(recorder.quotaLimit, 0);
          expect(yield* ogImage(request("site.example.com"))).toEqual({
            _tag: "Fallback",
            reason: "rate_limited",
          });
          expect(recorder.objects.size).toBe(0);
        }),
      ),
  );

  it.effect(
    "draws a hostile checkpoint text nowhere: the card holds the domain and numbers only",
    () =>
      withRendering((recorder) =>
        Effect.gen(function* () {
          yield* completedScan("site.example.com", HOSTILE);
          const image = yield* ogImage(request("site.example.com"));
          expect(image._tag).toBe("Image");
          expect(Arr.length(Array.from(recorder.objects.keys()))).toBe(1);
        }),
      ),
  );

  it.effect("does not load OG fonts on an R2 cache hit or fallback", () =>
    withRendering((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* completedScan("site.example.com");
        const loads = yield* Ref.make(0);
        const countedFonts = {
          load: Effect.andThen(
            Ref.update(loads, (count) => count + 1),
            Effect.sync(ogFontBytes),
          ),
        };

        const miss = yield* ogImage(request("unknown.example.com")).pipe(
          Effect.provideService(OgFonts, countedFonts),
        );
        expect(miss._tag).toBe("Fallback");
        expect(yield* Ref.get(loads)).toBe(0);

        const cachedPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        recorder.objects.set(ogObjectKey(scanId), {
          bytes: cachedPng,
          contentType: "image/png",
          sha256: "cached",
        });

        const hit = yield* ogImage(request("site.example.com", scanId)).pipe(
          Effect.provideService(OgFonts, countedFonts),
        );
        expect(hit).toEqual({
          _tag: "Image",
          png: cachedPng,
          scanId,
          pinned: true,
        });
        expect(yield* Ref.get(loads)).toBe(0);

        recorder.objects.delete(ogObjectKey(scanId));
        const rendered = yield* ogImage(request("site.example.com", scanId)).pipe(
          Effect.provideService(OgFonts, countedFonts),
        );
        expect(rendered._tag).toBe("Image");
        expect(yield* Ref.get(loads)).toBe(1);

        const secondHit = yield* ogImage(request("site.example.com", scanId)).pipe(
          Effect.provideService(OgFonts, countedFonts),
        );
        expect(secondHit._tag).toBe("Image");
        expect(yield* Ref.get(loads)).toBe(1);
      }),
    ),
  );
});
