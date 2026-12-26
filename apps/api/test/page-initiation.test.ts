import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import { PageScanning } from "@isagentready/db/PageScanning";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { initiateScans, type InitiationSettings } from "../src/scans/initiation.ts";
import { initiatePageScan, PageScanWorkflows } from "../src/scans/pageInitiation.ts";
import {
  type ClientActor,
  defaultScanLimits,
  type ScanLimits,
  ScanQuota,
} from "../src/scans/quota.ts";
import {
  makeRecorder,
  type Recorder,
  type TestServices,
  testServices,
  unitsTaken,
} from "./support/harness.ts";

const settings = (limits: Partial<ScanLimits> = {}): InitiationSettings => ({
  limits: { ...defaultScanLimits, ...limits },
  startGraceMs: 60_000,
});

const actor: ClientActor = { kind: "ip", ip: "198.51.100.7" };
const other: ClientActor = { kind: "ip", ip: "203.0.113.9" };
const DOCS = "https://example.com/docs/";

const ipBucket = "scan:198.51.100.7";
const siteBucket = "page_scan_site:example.com";
const siteIpBucket = "page_scan_site_ip:example.com:198.51.100.7";

/** The units of the three buckets of `actor` for `example.com`: client, domain, domain and client. */
const units = (recorder: Recorder): ReadonlyArray<number> =>
  Arr.map([ipBucket, siteBucket, siteIpBucket], (key) => unitsTaken(recorder, key));

const countOf = (table: "page_scans" | "page_targets" | "scans" | "websites") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT count(*) AS n FROM ${sql(table)}`;
    return Number(rows[0]?.["n"]);
  });

const withRecorder = <A, E>(
  body: (recorder: Recorder) => Effect.Effect<A, E, TestServices>,
  options: { readonly failStart?: boolean } = {},
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    return yield* body(recorder).pipe(Effect.provide(testServices(recorder, options)));
  });

const complete = (scanId: string) =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    yield* pageScanning.markRunning(scanId);
    yield* pageScanning.completeScan({
      scanId,
      result: { outcome: "scored", pageScore: 80 },
      documentSha256: new Uint8Array(32),
    });
  });

/** An active page scan of `DOCS` whose workflow is gone, after the start grace. */
const orphanOf = (recorder: Recorder, limits: Partial<ScanLimits> = {}) =>
  Effect.gen(function* () {
    const first = yield* initiatePageScan(DOCS, actor, settings(limits));
    yield* Ref.set(recorder.live, new Set());
    yield* TestClock.adjust("2 minutes");
    return first.scan.id;
  });

describe("initiatePageScan plans", () => {
  it.effect("an invalid URL creates nothing and counts nothing", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const path = yield* Effect.flip(
          initiatePageScan("https://example.com/a%zz", actor, settings()),
        );
        expect(path).toMatchObject({
          _tag: "@isagentready/api/ScanValidationFailed",
          message: "URL has an invalid path",
        });
        const host = yield* Effect.flip(
          initiatePageScan("http://127.0.0.1/docs", actor, settings()),
        );
        expect(host).toMatchObject({ message: "Cannot scan local or private addresses" });
        expect(yield* countOf("page_targets")).toBe(0);
        expect(recorder.counters.size).toBe(0);
      }),
    ),
  );

  it.effect("a new page scan takes one unit of each bucket and starts its workflow", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const result = yield* initiatePageScan(
          "https://www.example.com/a/../docs/?token=x#y",
          actor,
          settings(),
        );
        expect(result.state).toBe("created");
        expect(result.scan).toMatchObject({ status: "pending", target_id: result.target.id });
        expect(result.target).toMatchObject({
          domain: "example.com",
          origin: "https://example.com",
          path: "/docs/",
        });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([result.scan.id]);
        expect(units(recorder)).toEqual([1, 1, 1]);
      }),
    ),
  );

  it.effect("an active page scan with a live workflow is reused without a unit", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiatePageScan(DOCS, actor, settings());
        yield* TestClock.adjust("2 minutes");
        const second = yield* initiatePageScan(DOCS, other, settings());
        expect(second.state).toBe("active");
        expect(second.scan.id).toBe(first.scan.id);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([first.scan.id]);
        expect(units(recorder)).toEqual([1, 1, 1]);
      }),
    ),
  );

  it.effect("a young page scan counts as live before its workflow starts", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiatePageScan(DOCS, actor, settings());
        yield* Ref.set(recorder.live, new Set());
        const second = yield* initiatePageScan(DOCS, actor, settings());
        expect(second.state).toBe("active");
        expect(second.scan.id).toBe(first.scan.id);
      }),
    ),
  );

  it.effect("a page scan completed in the last hour is reused, also with a used up quota", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const limits = settings({ scansPerIpPerHour: 1 });
        const first = yield* initiatePageScan(DOCS, actor, limits);
        yield* complete(first.scan.id);
        const second = yield* initiatePageScan(DOCS, actor, limits);
        expect(second).toMatchObject({ state: "cooldown", scan: { page_score: 80 } });
        expect(second.scan.id).toBe(first.scan.id);
        expect(units(recorder)).toEqual([1, 1, 1]);
        yield* TestClock.adjust("61 minutes");
        const third = yield* initiatePageScan(DOCS, actor, limits);
        expect(third.state).toBe("created");
        expect(third.target.id).toBe(first.target.id);
      }),
    ),
  );

  it.effect("a failed page scan starts no cooldown", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const first = yield* initiatePageScan(DOCS, actor, settings());
        const pageScanning = yield* PageScanning;
        yield* pageScanning.failScan(first.scan.id, "test");
        const second = yield* initiatePageScan(DOCS, actor, settings());
        expect(second.state).toBe("created");
        expect(units(recorder)).toEqual([2, 2, 2]);
      }),
    ),
  );

  it.effect("another path and another scheme are other targets", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const results = yield* Effect.forEach(
          [DOCS, "https://example.com/docs", "http://example.com/docs/"],
          (url) => initiatePageScan(url, actor, settings()),
        );
        expect(Arr.map(results, (result) => result.state)).toEqual([
          "created",
          "created",
          "created",
        ]);
        expect(yield* countOf("page_targets")).toBe(3);
        // The budgets count per domain, not per scheme or path.
        expect(units(recorder)).toEqual([3, 3, 3]);
      }),
    ),
  );

  it.effect("an orphan is replaced, and its subscribers see the failure one time", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const orphanId = yield* orphanOf(recorder);
        const second = yield* initiatePageScan(DOCS, actor, settings());
        expect(second.state).toBe("created");
        expect(second.scan.id).not.toBe(orphanId);
        const pageScanning = yield* PageScanning;
        const orphan = yield* pageScanning.getScan(orphanId);
        expect(Option.map(orphan, (scan) => scan.status)).toEqual(Option.some("failed"));
        const message = "Scan had no executable background job and was replaced.";
        expect(yield* Ref.get(recorder.updates)).toEqual([
          { scanId: orphanId, update: { _tag: "Failed", error: message } },
        ]);
        expect(units(recorder)).toEqual([2, 2, 2]);
      }),
    ),
  );

  it.effect("a workflow that does not start leaves the page scan for the cron repair", () =>
    withRecorder(
      (recorder) =>
        Effect.gen(function* () {
          const result = yield* initiatePageScan(DOCS, actor, settings());
          expect(result.state).toBe("created");
          expect(yield* countOf("page_scans")).toBe(1);
          expect(units(recorder)).toEqual([1, 1, 1]);
        }),
      { failStart: true },
    ),
  );

  it.effect("a workflow status that is not available creates and counts nothing", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        yield* orphanOf(recorder);
        const workflows = yield* PageScanWorkflows;
        const error = yield* Effect.flip(
          initiatePageScan(DOCS, actor, settings()).pipe(
            Effect.provideService(PageScanWorkflows, {
              ...workflows,
              isLive: () => Effect.die("engine down"),
            }),
          ),
        );
        expect(error._tag).toBe("@isagentready/api/ScanServiceUnavailable");
        expect(yield* countOf("page_scans")).toBe(1);
        expect(units(recorder)).toEqual([1, 1, 1]);
      }),
    ),
  );
});

describe("page scan independence", () => {
  it.effect("a page scan and a site scan of one domain do not reuse or block each other", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const page = yield* initiatePageScan("http://example.com/", actor, settings());
        expect(yield* countOf("websites")).toBe(0);
        expect(yield* countOf("scans")).toBe(0);
        const site = yield* initiateScans(["https://example.com/"], actor, settings());
        expect(site.scans[0]?.state).toBe("created");
        expect(site.scans[0]?.website.url).toBe("https://example.com/");
        expect(yield* Ref.get(recorder.started)).toEqual([site.scans[0]?.scan.id]);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([page.scan.id]);
        // They share the quota of the client. Only the page scan takes the budgets of the domain.
        expect(units(recorder)).toEqual([2, 1, 1]);
      }),
    ),
  );
});

describe("page scan quota", () => {
  it.effect("all domains share one budget until midnight UTC", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const limits = settings({ pageScansGlobalPerDay: 1 });
        const url = "https://example.org/other";
        yield* TestClock.setTime(Date.parse("2027-01-01T10:30:00Z"));
        const first = yield* initiatePageScan(DOCS, actor, limits);
        yield* TestClock.adjust("1 hour");
        const denied = yield* Effect.flip(initiatePageScan(url, other, limits));
        expect(denied).toMatchObject({
          _tag: "@isagentready/api/PageScanRateLimited",
          reason: "page_scan_budget",
          limit: 1,
          retryAfterSeconds: 45_000,
        });
        expect(yield* countOf("page_targets")).toBe(1);
        expect(yield* countOf("page_scans")).toBe(1);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([first.scan.id]);
        expect(unitsTaken(recorder, "scan:203.0.113.9")).toBe(0);
        expect(unitsTaken(recorder, "page_scan_site:example.org")).toBe(0);
        expect((yield* initiatePageScan(DOCS, other, limits)).state).toBe("active");
        yield* complete(first.scan.id);
        expect((yield* initiatePageScan(DOCS, other, limits)).state).toBe("cooldown");
        expect((yield* initiateScans([url], other, limits)).scans[0]?.state).toBe("created");

        yield* TestClock.setTime(Date.parse("2027-01-01T23:59:59.999Z"));
        expect(yield* Effect.flip(initiatePageScan(url, other, limits))).toMatchObject({
          retryAfterSeconds: 1,
        });
        yield* TestClock.adjust("1 millis");
        expect((yield* initiatePageScan(url, other, limits)).state).toBe("created");
      }),
    ),
  );

  it.effect("an hourly refusal returns the daily unit for another domain", () =>
    withRecorder(() =>
      Effect.gen(function* () {
        const limits = settings({ pageScansGlobalPerDay: 2, pageScansPerDomainPerHour: 1 });
        yield* initiatePageScan(DOCS, actor, limits);
        const denied = yield* Effect.flip(
          initiatePageScan("https://example.com/other", other, limits),
        );
        expect(denied).toMatchObject({ retryAfterSeconds: 3600 });
        const next = yield* initiatePageScan("https://example.org/", other, limits);
        expect(next.state).toBe("created");
        expect(
          yield* Effect.flip(initiatePageScan("https://example.net/", actor, limits)),
        ).toMatchObject({
          retryAfterSeconds: 86_400,
        });
      }),
    ),
  );

  const denials: ReadonlyArray<{
    readonly name: string;
    readonly limits: Partial<ScanLimits>;
    readonly reason: "scan_quota" | "page_scan_budget";
  }> = [
    {
      name: "the domain",
      limits: { pageScansPerDomainPerHour: 1 },
      reason: "page_scan_budget",
    },
    {
      name: "the domain and the address",
      limits: { pageScansPerDomainAndIpPerHour: 1 },
      reason: "page_scan_budget",
    },
    { name: "the address", limits: { scansPerIpPerHour: 1 }, reason: "scan_quota" },
  ];

  it.effect.each(denials)(
    "a denial of the bucket of $name creates no row and gives each unit back",
    ({ limits, reason }) =>
      withRecorder((recorder) =>
        Effect.gen(function* () {
          yield* initiatePageScan(DOCS, actor, settings(limits));
          const error = yield* Effect.flip(
            initiatePageScan("https://example.com/other", actor, settings(limits)),
          );
          expect(error).toMatchObject({
            _tag: "@isagentready/api/PageScanRateLimited",
            reason,
            retryAfterSeconds: 3600,
          });
          expect(units(recorder)).toEqual([1, 1, 1]);
          expect(yield* countOf("page_targets")).toBe(1);
          expect(yield* countOf("page_scans")).toBe(1);
          yield* TestClock.adjust("1 hour");
          const later = yield* initiatePageScan(
            "https://example.com/other",
            actor,
            settings(limits),
          );
          expect(later.state).toBe("created");
        }),
      ),
  );

  it.effect("the budget of a domain counts all addresses, the other budget one address", () =>
    withRecorder(() =>
      Effect.gen(function* () {
        const limits = settings({
          pageScansPerDomainPerHour: 3,
          pageScansPerDomainAndIpPerHour: 2,
        });
        const start = (path: string, client: ClientActor) =>
          Effect.result(initiatePageScan(`https://example.com${path}`, client, limits));
        const results = yield* Effect.all([
          start("/1", actor),
          start("/2", actor),
          start("/3", actor),
          start("/4", other),
          start("/5", other),
        ]);
        expect(Arr.map(results, (result) => result._tag)).toEqual([
          "Success",
          "Success",
          "Failure",
          "Success",
          "Failure",
        ]);
        // Another domain has its own budget.
        const elsewhere = yield* initiatePageScan("https://example.org/", actor, limits);
        expect(elsewhere.state).toBe("created");
      }),
    ),
  );

  it.effect("a denial leaves an orphan unchanged", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const limits = { pageScansPerDomainAndIpPerHour: 1 };
        const orphanId = yield* orphanOf(recorder, limits);
        yield* Effect.flip(initiatePageScan(DOCS, actor, settings(limits)));
        const pageScanning = yield* PageScanning;
        const orphan = yield* pageScanning.getScan(orphanId);
        expect(Option.map(orphan, (scan) => scan.status)).toEqual(Option.some("pending"));
        expect(yield* Ref.get(recorder.updates)).toEqual([]);
      }),
    ),
  );

  it.effect("a failed batch gives the units of each bucket back", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TRIGGER refuse_page_scans BEFORE INSERT ON page_scans
          BEGIN SELECT RAISE(ABORT, 'test'); END`;
        const error = yield* Effect.flip(initiatePageScan(DOCS, actor, settings()));
        expect(error._tag).toBe("@isagentready/db/DatabaseError");
        expect(units(recorder)).toEqual([0, 0, 0]);
        expect(unitsTaken(recorder, "page_scan_global:0")).toBe(0);
        expect(yield* countOf("page_targets")).toBe(0);
        expect(yield* Ref.get(recorder.startedPages)).toEqual([]);
      }),
    ),
  );
});

describe("page scan faults", () => {
  const lost = new DatabaseError({ operation: "test", message: "Network connection lost" });

  /** Runs an initiation whose batch commits, but whose answer is lost. */
  const lostAnswer = (overrides: Partial<PageScanning["Service"]> = {}) =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      return yield* initiatePageScan(DOCS, actor, settings()).pipe(
        Effect.provideService(PageScanning, {
          ...pageScanning,
          createScans: (plans, options) =>
            Effect.andThen(pageScanning.createScans(plans, options), Effect.fail(lost)),
          ...overrides,
        }),
      );
    });

  it.effect("a lost answer of a committed batch gives the page scan and keeps its units", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const result = yield* lostAnswer();
        expect(result).toMatchObject({ state: "created", target: { path: "/docs/" } });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([result.scan.id]);
        expect(units(recorder)).toEqual([1, 1, 1]);
      }),
    ),
  );

  it.effect("a page scan that another request replaced before the read is not started", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const services = yield* Effect.context<TestServices>();
        const pageScanning = yield* PageScanning;
        const replacement = yield* Ref.make("");
        const result = yield* lostAnswer({
          getScanDetail: (scanId) =>
            Effect.gen(function* () {
              yield* TestClock.adjust("61 seconds");
              const next = yield* Effect.orDie(initiatePageScan(DOCS, other, settings()));
              yield* Ref.set(replacement, next.scan.id);
              return yield* pageScanning.getScanDetail(scanId);
            }).pipe(Effect.provide(services)),
        });
        const id = yield* Ref.get(replacement);
        expect(result).toMatchObject({ state: "active", scan: { id, status: "pending" } });
        expect(yield* Ref.get(recorder.startedPages)).toEqual([id]);
        // One unit per created row: the replaced page scan and its replacement.
        expect(unitsTaken(recorder, siteBucket)).toBe(2);
        expect(unitsTaken(recorder, ipBucket)).toBe(1);
      }),
    ),
  );

  it.effect("a request whose page scan was replaced and ended creates no second page scan", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const orphanId = yield* orphanOf(recorder);
        const services = yield* Effect.context<TestServices>();
        const pageScanning = yield* PageScanning;
        const error = yield* Effect.flip(
          lostAnswer({
            getScanDetail: (scanId) =>
              Effect.gen(function* () {
                yield* TestClock.adjust("61 seconds");
                const next = yield* Effect.orDie(initiatePageScan(DOCS, other, settings()));
                yield* pageScanning.cancelScan(next.scan.id);
                return yield* pageScanning.getScanDetail(scanId);
              }).pipe(Effect.provide(services)),
          }),
        );
        expect(error).toMatchObject({
          _tag: "@isagentready/api/ScanCreationFailed",
          reason: "active_page_scan_changed",
        });
        // The first page scan, its replacement by this request, and the one of the other client.
        expect(yield* countOf("page_scans")).toBe(3);
        expect(unitsTaken(recorder, ipBucket)).toBe(2);
        expect(unitsTaken(recorder, siteBucket)).toBe(3);
        // The subscribers of each replaced page scan see one failure.
        const failed = yield* Ref.get(recorder.updates);
        expect(failed).toHaveLength(2);
        expect(Arr.map(failed, (entry) => entry.scanId)).toContain(orphanId);
      }),
    ),
  );

  it.effect("the units stay taken when the result of the batch stays unknown", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(lostAnswer({ getScanDetail: () => Effect.fail(lost) }));
        expect(error).toEqual(lost);
        expect(yield* countOf("page_scans")).toBe(1);
        expect(units(recorder)).toEqual([1, 1, 1]);
      }),
    ),
  );

  it.effect("a refund that fails does not stop the refunds of the other buckets", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const quota = yield* ScanQuota;
        const sql = yield* SqlClient.SqlClient;
        const broken = ScanQuota.of({
          ...quota,
          refund: (key, requestId) =>
            key === siteBucket ? Effect.die("counter down") : quota.refund(key, requestId),
        });
        const start = (limits: Partial<ScanLimits>) =>
          Effect.flip(
            initiatePageScan(DOCS, actor, settings(limits)).pipe(
              Effect.provideService(ScanQuota, broken),
            ),
          );
        const denied = yield* start({ scansPerIpPerHour: 0 });
        expect(denied._tag).toBe("@isagentready/api/ScanServiceUnavailable");
        expect(units(recorder)).toEqual([0, 1, 0]);
        yield* sql`CREATE TRIGGER refuse_page_scans BEFORE INSERT ON page_scans
          BEGIN SELECT RAISE(ABORT, 'test'); END`;
        const aborted = yield* start({});
        expect(aborted._tag).toBe("@isagentready/api/ScanServiceUnavailable");
        expect(units(recorder)).toEqual([0, 2, 0]);
      }),
    ),
  );
});

describe("page scan concurrency", () => {
  it.effect("requests at the same time for one target give one page scan and one unit", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const results = yield* Effect.all(
          Arr.makeBy(8, (index) =>
            initiatePageScan(DOCS, index % 2 === 0 ? actor : other, settings()),
          ),
          { concurrency: "unbounded" },
        );
        expect(Arr.dedupe(Arr.map(results, (result) => result.scan.id))).toHaveLength(1);
        expect(Arr.filter(results, (result) => result.state === "created")).toHaveLength(1);
        expect(yield* countOf("page_scans")).toBe(1);
        expect(yield* Ref.get(recorder.startedPages)).toHaveLength(1);
        expect(unitsTaken(recorder, siteBucket)).toBe(1);
        expect(unitsTaken(recorder, ipBucket) + unitsTaken(recorder, "scan:203.0.113.9")).toBe(1);
      }),
    ),
  );

  it.effect("two requests at the same time for one orphan replace it one time", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const orphanId = yield* orphanOf(recorder);
        const [a, b] = yield* Effect.all(
          [initiatePageScan(DOCS, actor, settings()), initiatePageScan(DOCS, other, settings())],
          { concurrency: "unbounded" },
        );
        expect(a.scan.id).toBe(b.scan.id);
        expect(a.scan.id).not.toBe(orphanId);
        expect(yield* countOf("page_scans")).toBe(2);
        expect(unitsTaken(recorder, siteBucket)).toBe(2);
      }),
    ),
  );

  it.effect("requests at the same time for many pages do not pass a budget", () =>
    withRecorder((recorder) =>
      Effect.gen(function* () {
        const results = yield* Effect.all(
          Arr.makeBy(6, (index) =>
            Effect.result(
              initiatePageScan(
                `https://example.com/${index}`,
                actor,
                settings({ pageScansPerDomainAndIpPerHour: 2 }),
              ),
            ),
          ),
          { concurrency: "unbounded" },
        );
        expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(2);
        expect(yield* countOf("page_scans")).toBe(2);
        expect(units(recorder)).toEqual([2, 2, 2]);
      }),
    ),
  );
});
