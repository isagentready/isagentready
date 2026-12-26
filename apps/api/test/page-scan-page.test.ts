/**
 * The internal endpoints of the page of a page scan, through the frame and the
 * router of the Worker, on the real migrations.
 */
import { describe, expect, it } from "@effect/vitest";
import { PageScanning } from "@isagentready/db/PageScanning";
import { PageScanModel } from "@isagentready/scan-page/page-scan";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { noTestRoutes } from "../src/config/testLane.ts";
import { requestLimits, RequestQuota } from "../src/http/frame/rateLimit.ts";
import { scanPageLimits } from "../src/http/handlers/webReads.ts";
import { PageScansEnabled } from "../src/scans/kind.ts";
import { ScanQuota } from "../src/scans/quota.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, type Recorder, testServices } from "./support/harness.ts";
import { completePageScan, completeWithoutDocument } from "./support/pageScans.ts";

const BASE = "https://api.example";
const SECRET = "token-7f3a";
const DOCS = `https://example.com/docs/${SECRET}`;
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

const servicesOf = (recorder: Recorder, burstOpen: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(burstOpen),
    faviconDoubles(),
  );

const run = <A, E>(
  body: (recorder: Recorder) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof servicesOf>>>,
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const burstOpen = yield* Ref.make(true);
    return yield* body(recorder).pipe(Effect.provide(servicesOf(recorder, burstOpen)));
  });

const send = (path: string, form?: Readonly<Record<string, string>>, pageScans = true) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        headers: { "cf-connecting-ip": "198.51.100.7" },
        ...(form === undefined ? {} : { method: "POST", body: new URLSearchParams(form) }),
      }),
      noTestRoutes,
      false,
      pageScans,
    ).pipe(Effect.provideService(PageScansEnabled, pageScans));
    const text = yield* Effect.promise(() => response.text());
    const body: unknown = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
      text,
    ).pipe(Effect.orElseSucceed(() => text));
    return { status: response.status, headers: response.headers, body };
  });

const start = (url: string) => send("/internal/web/page-scans", { url });

const Started = Schema.Struct({
  id: Schema.String,
  domain: Schema.String,
  state: Schema.Literals(["created", "active", "cooldown"]),
});

const started = (url: string) =>
  Effect.flatMap(start(url), ({ body }) => Schema.decodeUnknownEffect(Started)(body));

const pagePath = (id: string, domain = "example.com", locale = "en"): string =>
  `/internal/web/page-scan?${new URLSearchParams({ domain, scan_id: id, locale })}`;

/** The model of a page scan. Each member must be in the schema. */
const page = (id: string, domain?: string, locale?: string) =>
  Effect.flatMap(send(pagePath(id, domain, locale)), ({ body, status }) => {
    expect(status).toBe(200);
    return Schema.decodeUnknownEffect(PageScanModel)(body, { onExcessProperty: "error" });
  });

const exportPath = (id: string, format: string): string =>
  `/internal/web/page-scan-export?${new URLSearchParams({ domain: "example.com", scan_id: id, format })}`;

describe("with page scans off", () => {
  it.effect("answers 404 to each endpoint, and starts nothing", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const answers = [
          yield* send(pagePath(UNKNOWN_ID), undefined, false),
          yield* send(exportPath(UNKNOWN_ID, "markdown"), undefined, false),
          yield* send(`/internal/web/page-scans/${UNKNOWN_ID}/state`, undefined, false),
          yield* send("/internal/web/page-scans", { url: DOCS }, false),
        ];
        expect(Arr.map(answers, ({ status }) => status)).toEqual([404, 404, 404, 404]);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([]);
      }),
    ),
  );

  it.effect("answers 404 to a start also after the hourly requests of the visitor", () =>
    run(() =>
      Effect.gen(function* () {
        const statuses = yield* Effect.forEach(Arr.range(0, requestLimits.api), () =>
          Effect.map(
            send("/internal/web/page-scans", { url: DOCS }, false),
            ({ status }) => status,
          ),
        );
        expect(new Set(statuses)).toEqual(new Set([404]));
      }),
    ),
  );
});

describe("POST /internal/web/page-scans", () => {
  it.effect("says where the result is, for a new, an active and a recent page scan", () =>
    run(() =>
      Effect.gen(function* () {
        const created = yield* start(DOCS);
        expect(created.status).toBe(202);
        const { id } = yield* Schema.decodeUnknownEffect(Started)(created.body);
        // The answer does not repeat the path: the web app needs only the id.
        expect(created.body).toEqual({ id, domain: "example.com", state: "created" });
        const active = yield* start(`${DOCS}#top`);
        expect(active).toMatchObject({ status: 202, body: { id, state: "active" } });
        yield* completePageScan(id);
        const recent = yield* start(DOCS);
        expect(recent).toMatchObject({ status: 200, body: { id, state: "cooldown" } });
      }),
    ),
  );

  it.effect("gives the refusal of the public endpoint", () =>
    run(() =>
      Effect.gen(function* () {
        const refused = yield* start("https://example.com/%zz\u0000");
        expect(refused.status).toBe(422);
        expect(refused.body).toMatchObject({ detail: "URL has an invalid path" });
        for (const number of Arr.range(1, 5)) {
          expect((yield* start(`https://example.com/${number}`)).status).toBe(202);
        }
        const denied = yield* start(DOCS);
        expect(denied.status).toBe(429);
        expect(denied.body).toMatchObject({ reason: "page_scan_budget", retry_after: 3600 });
      }),
    ),
  );

  it.effect("distinguishes the daily budget from a site limit for the web form", () =>
    run(() =>
      Effect.gen(function* () {
        const quota = yield* ScanQuota;
        yield* quota.consume(
          { key: "page_scan_global:0", day: 0, limit: 10_000 },
          { requestId: "earlier", units: 10_000 },
        );
        const denied = yield* start(DOCS);
        expect(denied.status).toBe(429);
        expect(denied.body).toMatchObject({
          reason: "page_scan_budget",
          scope: "daily",
          retry_after: 86_400,
        });
      }),
    ),
  );

  it.effect("spends the request bucket of the public API", () =>
    run(() =>
      Effect.gen(function* () {
        const response = yield* start(DOCS);
        expect(response.headers.get("ratelimit-limit")).toBe("100");
      }),
    ),
  );
});

describe("GET /internal/web/page-scan", () => {
  it.effect("gives a pending page scan its target and no report", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        expect(yield* page(id)).toMatchObject({
          kind: "page-scan",
          domain: "example.com",
          target: { url: DOCS, url_text: DOCS, path_text: `/docs/${SECRET}` },
          scan: { id, status: "pending" },
          recent: false,
          history: [],
          report: null,
        });
      }),
    ),
  );

  it.effect("gives a completed page scan its report without a score", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completePageScan(id);
        const english = yield* page(Str.toUpperCase(id));
        const dutch = yield* page(id, "WWW.example.com", "nl");
        if (english.kind === "missing" || dutch.kind === "missing") {
          return expect.unreachable("expected the page scan");
        }
        expect(english).toMatchObject({ recent: true, history: [{ id, outcome: "scored" }] });
        expect(english.report).toMatchObject({ page_score: null, score_bands: null, site: null });
        const checkpoints = Arr.flatMap(english.report?.categories ?? [], (item) => [
          ...item.checkpoints,
        ]);
        expect(checkpoints.length).toBeGreaterThan(10);
        expect(new Set(Arr.map(checkpoints, ({ max_score }) => max_score))).toEqual(
          new Set([null]),
        );
        expect(english.report?.categories[0]?.label).toBe("Access and discovery");
        expect(dutch.report?.categories[0]?.label).toBe("Toegang en vindbaarheid");
        yield* TestClock.adjust("61 minutes");
        expect(yield* page(id)).toMatchObject({ recent: false });
      }),
    ),
  );

  it.effect("keeps the 10 newest page scans of the page in its history", () =>
    run(() =>
      Effect.gen(function* () {
        const ids: Array<string> = [];
        for (const _ of Arr.range(1, 11)) {
          const { id } = yield* started(DOCS);
          yield* completePageScan(id);
          ids.unshift(id);
          yield* TestClock.adjust("61 minutes");
        }
        const model = yield* page(ids[0] ?? "");
        expect(model.kind === "missing" ? [] : Arr.map(model.history, ({ id }) => id)).toEqual(
          Arr.take(ids, 10),
        );
      }),
    ),
  );

  it.effect("gives the end of a failed and of a canceled page scan", () =>
    run(() =>
      Effect.gen(function* () {
        const pageScanning = yield* PageScanning;
        const failed = yield* started(DOCS);
        yield* pageScanning.failScan(failed.id, "Domain not found. Check if the URL is correct.");
        expect(yield* page(failed.id)).toMatchObject({
          scan: { status: "failed", failure_kind: "not_found" },
          report: null,
        });
        const canceled = yield* started(DOCS);
        yield* pageScanning.cancelScan(canceled.id);
        expect(yield* page(canceled.id)).toMatchObject({
          scan: { status: "canceled", failure_kind: null },
          report: null,
        });
      }),
    ),
  );

  it.effect("gives a completed page scan no report when its result is not readable", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        yield* completeWithoutDocument(id);
        expect(yield* page(id)).toMatchObject({ scan: { status: "completed" }, report: null });
      }),
    ),
  );

  it.effect("gives the missing state for an unknown id and for another domain", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        for (const model of [
          yield* page(UNKNOWN_ID),
          yield* page("not-an-id"),
          yield* page(id, "other.example"),
          yield* page(id, ""),
        ]) {
          expect(model).toEqual({ kind: "missing" });
        }
      }),
    ),
  );

  it.effect("writes no log line with the path", () =>
    run(() =>
      Effect.gen(function* () {
        const lines: Array<string> = [];
        const logger = Logger.layer([
          Logger.map(Logger.formatJson, (line) => void lines.push(line)),
        ]);
        yield* Effect.gen(function* () {
          const { id } = yield* started(DOCS);
          yield* completeWithoutDocument(id);
          yield* page(id);
          yield* send(exportPath(id, "markdown"));
        }).pipe(Effect.provide(logger));
        expect(lines.length).toBeGreaterThan(0);
        expect(Arr.join(lines, "\n")).not.toContain(SECRET);
      }),
    ),
  );

  it.effect("answers 429 after the hourly read limit of the scan page", () =>
    run(() =>
      Effect.gen(function* () {
        const quota = yield* RequestQuota;
        for (const _ of Arr.range(1, scanPageLimits.read)) {
          yield* quota.hit("web_read:198.51.100.7", scanPageLimits.read);
        }
        const denied = yield* send(pagePath(UNKNOWN_ID));
        expect(denied.status).toBe(429);
        expect(denied.headers.get("retry-after")).not.toBeNull();
      }),
    ),
  );
});

describe("GET /internal/web/scan-target", () => {
  const check = (url: string, pageScans = true) =>
    Effect.map(
      send(`/internal/web/scan-target?${new URLSearchParams({ url })}`, undefined, pageScans),
      ({ body }) => body,
    );
  const site = { ok: true, url: "https://example.com/", domain: "example.com" };

  it.effect("gives the page of a URL with a path, without its query", () =>
    run(() =>
      Effect.gen(function* () {
        expect(yield* check(` Example.com/docs/${SECRET}?token=1#top`)).toEqual({
          ...site,
          page: { url: DOCS, path_text: `/docs/${SECRET}` },
        });
        const long = yield* check(`example.com/${Str.repeat("a", 900)}`);
        expect(long).toMatchObject({
          page: { url: `https://example.com/${Str.repeat("a", 900)}` },
        });
        expect(long).not.toMatchObject({ page: { path_text: `/${Str.repeat("a", 900)}` } });
      }),
    ),
  );

  it.effect("gives only the site for a URL without a path and for a path that is refused", () =>
    run(() =>
      Effect.gen(function* () {
        for (const url of ["example.com", "https://example.com/?a=/b", "example.com/#/route"]) {
          expect(yield* check(url), url).toEqual(site);
        }
        expect(yield* check(`example.com/${Str.repeat("a", 1_100)}`)).toEqual(site);
      }),
    ),
  );

  it.effect("gives no page while page scans are off", () =>
    run(() =>
      Effect.gen(function* () {
        expect(yield* check(DOCS, false)).toEqual(site);
      }),
    ),
  );
});

describe("GET /internal/web/page-scans/{id}/state", () => {
  it.effect("gives the status and the failure text, and 404 for an unknown id", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        const path = `/internal/web/page-scans/${id}/state`;
        expect((yield* send(path)).body).toEqual({
          id,
          status: "pending",
          queue_position: 0,
          error_message: null,
        });
        yield* (yield* PageScanning).failScan(id, "Scan failed.");
        expect((yield* send(path)).body).toMatchObject({
          status: "failed",
          error_message: "Scan failed.",
        });
        expect((yield* send(`/internal/web/page-scans/${UNKNOWN_ID}/state`)).status).toBe(404);
      }),
    ),
  );
});

describe("GET /internal/web/page-scan-export", () => {
  it.effect("gives the Markdown and the prompt of a completed page scan, and 404 otherwise", () =>
    run(() =>
      Effect.gen(function* () {
        const { id } = yield* started(DOCS);
        expect((yield* send(exportPath(id, "markdown"))).status).toBe(404);
        yield* completePageScan(id);
        const markdown = yield* send(exportPath(id, "markdown"));
        expect(markdown.body).toEqual({
          text: expect.stringMatching(/^# AI Agent Readiness Page Report\n/u),
        });
        const prompt = yield* send(exportPath(id, "prompt"));
        expect(prompt.body).toEqual({ text: expect.stringMatching(/^Improve the AI agent/u) });
        expect((yield* send(exportPath(UNKNOWN_ID, "prompt"))).status).toBe(404);
      }),
    ),
  );
});
