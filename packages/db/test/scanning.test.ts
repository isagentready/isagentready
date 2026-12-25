import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { Leads } from "../src/Leads.ts";
import { reportRequestState } from "../src/Rows.ts";
import { MAX_REPORT_ATTEMPTS, Scanning } from "../src/Scanning.ts";
import { completedScan, pendingScan, rankedWebsite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";
import { type RecordedStatement, recordingSqliteTestLayer } from "./support/sqlite-client.ts";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

const layer = withDatabase(Layer.merge(Scanning.layer, Leads.layer));
const version = { methodologyVersion: "2026-10-30" };
const HOUR = 3_600_000;

describe("Scanning websites", () => {
  it.effect("finds or creates one website per domain", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const first = yield* scanning.findOrCreateWebsite({
        url: "https://a.example:8443",
        domain: "a.example",
      });
      const second = yield* scanning.findOrCreateWebsite({
        url: "https://a.example",
        domain: "a.example",
      });
      expect(second.id).toBe(first.id);
      expect(second.url).toBe("https://a.example:8443");
      expect(
        yield* scanning.existingWebsiteDomains(["a.example", "a.example.", "missing.example"]),
      ).toEqual(["a.example"]);
      expect(yield* scanning.existingWebsiteDomains([])).toEqual([]);
      expect(Option.isNone(yield* scanning.getWebsiteByDomain("b.example"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Scanning.createScans", () => {
  it.effect("creates a scan when the website has no active or recent scan", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      const [scan] = yield* scanning.createScans([{ kind: "new", websiteId: site.id }], version);
      expect(scan?.status).toBe("pending");
      expect(scan?.methodology_version).toBe("2026-10-30");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "rejects a new scan while one is active or inside the cooldown, and allows it after",
    () =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const site = yield* website("a.example");
        yield* pendingScan(site.id);
        const active = yield* Effect.flip(
          scanning.createScans([{ kind: "new", websiteId: site.id }], version),
        );
        expect(active._tag).toBe("@isagentready/db/BatchConflict");

        const other = yield* website("b.example");
        yield* completedScan(other.id, { score: 50, at: 10 * HOUR });
        yield* TestClock.setTime(10 * HOUR + HOUR - 1);
        const cooldown = yield* Effect.flip(
          scanning.createScans([{ kind: "new", websiteId: other.id }], version),
        );
        expect(cooldown._tag).toBe("@isagentready/db/BatchConflict");
        yield* TestClock.setTime(10 * HOUR + HOUR + 1);
        const after = yield* scanning.createScans([{ kind: "new", websiteId: other.id }], version);
        expect(after).toHaveLength(1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("creates scans with the given ids, and reads them back in the order of the ids", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const a = yield* website("a.example");
      const b = yield* website("b.example");
      const created = yield* scanning.createScans(
        [
          { kind: "new", websiteId: a.id, id: "scan-2" },
          { kind: "new", websiteId: b.id, id: "scan-1" },
        ],
        version,
      );
      expect(Arr.map(created, (scan) => [scan.id, scan.website_id])).toEqual([
        ["scan-2", a.id],
        ["scan-1", b.id],
      ]);
      expect(yield* scanning.getScans(["scan-2", "missing", "scan-1"])).toEqual(created);
      expect(yield* scanning.getScans(["missing"])).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  // Two requests for one website race. The first batch wins; the second fails as a whole.
  it.effect("lets only one of two racing batches create the scan", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* website("race.example");
      const results = yield* Effect.all(
        [
          Effect.result(scanning.createScans([{ kind: "new", websiteId: site.id }], version)),
          Effect.result(scanning.createScans([{ kind: "new", websiteId: site.id }], version)),
        ],
        { concurrency: 2 },
      );
      expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(1);
      const rows = yield* sql`SELECT count(*) AS n FROM scans WHERE website_id = ${site.id}`;
      expect(rows[0]?.["n"]).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rolls back every scan of a comparison when one plan fails", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const sql = yield* SqlClient.SqlClient;
      const a = yield* website("a.example");
      const b = yield* website("b.example");
      yield* pendingScan(b.id);
      const error = yield* Effect.flip(
        scanning.createScans(
          [
            { kind: "new", websiteId: a.id },
            { kind: "new", websiteId: b.id },
          ],
          version,
        ),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      const rows = yield* sql`SELECT count(*) AS n FROM scans WHERE website_id = ${a.id}`;
      expect(rows[0]?.["n"]).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("replaces an orphan active scan atomically, and fails when the orphan moved on", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      const orphan = yield* pendingScan(site.id);
      const [replacement] = yield* scanning.createScans(
        [{ kind: "replace", websiteId: site.id, orphan }],
        version,
      );
      expect(replacement?.status).toBe("pending");
      const old = Option.getOrThrow(yield* scanning.getScan(orphan.id));
      expect(old.status).toBe("failed");
      expect(old.error_message).toBe("Scan had no executable background job and was replaced.");

      const again = yield* Effect.flip(
        scanning.createScans([{ kind: "replace", websiteId: site.id, orphan }], version),
      );
      expect(again._tag).toBe("@isagentready/db/BatchConflict");
    }).pipe(Effect.provide(layer)),
  );

  // The caller read the orphan as pending, then its workflow marked it running.
  it.effect("does not replace an orphan that changed after the read", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* website("a.example");
      yield* TestClock.setTime(1_000);
      const orphan = yield* pendingScan(site.id);
      yield* TestClock.setTime(90_000);
      const resumed = Option.getOrThrow(yield* scanning.markRunning(orphan.id));
      yield* TestClock.setTime(90_001);
      const error = yield* Effect.flip(
        scanning.createScans([{ kind: "replace", websiteId: site.id, orphan }], version),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* scanning.getScan(orphan.id))).toEqual(resumed);
      const rows = yield* sql`SELECT count(*) AS n FROM scans WHERE website_id = ${site.id}`;
      expect(rows[0]?.["n"]).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  // A second start keeps the status and changes only the times.
  it.effect("does not replace a running orphan that started again after the read", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      const scan = yield* pendingScan(site.id);
      yield* TestClock.setTime(1_000);
      const orphan = Option.getOrThrow(yield* scanning.markRunning(scan.id));
      yield* TestClock.setTime(90_000);
      const resumed = Option.getOrThrow(yield* scanning.markRunning(scan.id));
      const error = yield* Effect.flip(
        scanning.createScans([{ kind: "replace", websiteId: site.id, orphan }], version),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* scanning.getScan(scan.id))).toEqual(resumed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("starts a monitoring starting scan only from the expected completed scan", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      const expected = yield* completedScan(site.id, { score: 50, at: 10 * HOUR });
      const [fresh] = yield* scanning.createScans(
        [{ kind: "starting", websiteId: site.id, expectedCompletedScanId: expected.id }],
        version,
      );
      expect(fresh?.status).toBe("pending");
      // The new scan is now the newest relevant scan, so a second start fails.
      const changed = yield* Effect.flip(
        scanning.createScans(
          [{ kind: "starting", websiteId: site.id, expectedCompletedScanId: expected.id }],
          version,
        ),
      );
      expect(changed._tag).toBe("@isagentready/db/BatchConflict");
      const none = yield* website("b.example");
      const started = yield* scanning.createScans(
        [{ kind: "starting", websiteId: none.id, expectedCompletedScanId: expected.id }],
        version,
      );
      expect(started).toHaveLength(1);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Scanning lifecycle", () => {
  it.effect("runs, completes and records the duration and the projection", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const { website: site, scan } = yield* rankedWebsite("a.example", 72, 5_000);
      expect(scan.status).toBe("completed");
      expect(scan.completed_at).toBe(5_000);
      expect(scan.scan_duration_ms).toBe(0);
      expect(scan.ranking_letter_grade).toBe("B");
      expect(scan.ranking_profile_results).toEqual({ default: { score: 72 } });
      const detail = Option.getOrThrow(yield* scanning.getScanDetail(scan.id));
      expect(detail.categories).toHaveLength(5);
      expect(detail.checkpoints).toHaveLength(5);
      expect(detail.website.latest_ranked_scan_id).toBe(scan.id);
      expect(detail.website.id).toBe(site.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the completion time of the stored document", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const scan = yield* pendingScan((yield* website("a.example")).id);
      yield* TestClock.setTime(1_000);
      yield* scanning.markRunning(scan.id);
      yield* TestClock.setTime(9_000);
      const completed = yield* scanning.completeScan({
        scanId: scan.id,
        overallScore: 10,
        letterGrade: "F",
        stableCoreScore: null,
        categories: [],
        ranking: {
          overallScore: 10,
          letterGrade: "F",
          profileResults: null,
          v1ProfileResults: null,
          projectionVersion: 2,
        },
        documentSha256: new Uint8Array(32),
        completedAt: 4_000,
      });
      const row = Option.getOrThrow(completed);
      expect([row.completed_at, row.scan_duration_ms, row.updated_at]).toEqual([
        4_000, 3_000, 9_000,
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a canceled scan cannot restart or complete", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const sql = yield* SqlClient.SqlClient;
      const site = yield* website("a.example");
      const scan = yield* pendingScan(site.id);
      expect(Option.isSome(yield* scanning.cancelScan(scan.id))).toBe(true);
      expect(Option.isNone(yield* scanning.markRunning(scan.id))).toBe(true);
      expect(Option.isNone(yield* scanning.cancelScan(scan.id))).toBe(true);
      const completion = yield* scanning.completeScan({
        scanId: scan.id,
        overallScore: 10,
        letterGrade: "F",
        stableCoreScore: null,
        categories: [{ category: "security", score: 1, maxScore: 2, weight: 15, checkpoints: [] }],
        ranking: {
          overallScore: 10,
          letterGrade: "F",
          profileResults: null,
          v1ProfileResults: null,
          projectionVersion: 2,
        },
        documentSha256: new Uint8Array(32),
      });
      expect(Option.isNone(completion)).toBe(true);
      const rows = yield* sql`SELECT count(*) AS n FROM scan_categories WHERE scan_id = ${scan.id}`;
      expect(rows[0]?.["n"]).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails an active scan once", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      const scan = yield* pendingScan(site.id);
      const failed = Option.getOrThrow(yield* scanning.failScan(scan.id, "timeout"));
      expect(failed.error_message).toBe("timeout");
      expect(Option.isNone(yield* scanning.failScan(scan.id, "again"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finds the active or recent scan, and a failed starting scan for one day", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      expect(Option.isNone(yield* scanning.activeOrRecentScan(site.id))).toBe(true);
      yield* TestClock.setTime(HOUR);
      const scan = yield* pendingScan(site.id);
      yield* scanning.failScan(scan.id, "boom");
      expect(Option.isNone(yield* scanning.activeOrRecentScan(site.id))).toBe(true);
      expect(Option.getOrNull(yield* scanning.activeOrRecentStartingScan(site.id))?.id).toBe(
        scan.id,
      );
      yield* TestClock.setTime(HOUR + 86_400_001);
      expect(Option.isNone(yield* scanning.activeOrRecentStartingScan(site.id))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finds a completed scan until its cooldown ends", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      const scan = yield* completedScan(site.id, { score: 50, at: 10 * HOUR });
      const found = Effect.map(
        Effect.all([
          scanning.activeOrRecentScan(site.id),
          scanning.activeOrRecentStartingScan(site.id),
        ]),
        (scans) => Arr.map(scans, (row) => Option.getOrNull(row)?.id),
      );
      yield* TestClock.setTime(11 * HOUR - 1);
      expect(yield* found).toEqual([scan.id, scan.id]);
      yield* TestClock.setTime(11 * HOUR);
      expect(yield* found).toEqual([undefined, undefined]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("tells whether a scan runs", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const scan = yield* pendingScan((yield* website("a.example")).id);
      expect(yield* scanning.isRunning(scan.id)).toBe(false);
      yield* scanning.markRunning(scan.id);
      expect(yield* scanning.isRunning(scan.id)).toBe(true);
      yield* scanning.failScan(scan.id, "boom");
      expect(yield* scanning.isRunning(scan.id)).toBe(false);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts the queue position among pending scans", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const first = yield* pendingScan((yield* website("a.example")).id);
      yield* TestClock.setTime(10);
      const second = yield* pendingScan((yield* website("b.example")).id);
      expect(yield* scanning.queuePosition(first.id)).toBe(1);
      expect(yield* scanning.queuePosition(second.id)).toBe(2);
      yield* scanning.markRunning(first.id);
      expect(yield* scanning.queuePosition(first.id)).toBe(0);
      expect(yield* scanning.queuePosition(second.id)).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives position 0 for an unknown scan and an empty queue", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      expect(yield* scanning.queuePosition("unknown")).toBe(0);
      const scan = yield* completedScan((yield* website("a.example")).id, { score: 50, at: 1 });
      expect(yield* scanning.queuePosition(scan.id)).toBe(0);
      yield* pendingScan((yield* website("b.example")).id);
      expect(yield* scanning.queuePosition("unknown")).toBe(0);
      expect(yield* scanning.queuePosition(scan.id)).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives pending scans with the same insert time the same queue position", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const first = yield* pendingScan((yield* website("a.example")).id);
      expect(yield* scanning.queuePosition(first.id)).toBe(1);
      const second = yield* pendingScan((yield* website("b.example")).id);
      expect(yield* scanning.queuePosition(first.id)).toBe(2);
      expect(yield* scanning.queuePosition(second.id)).toBe(2);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Scanning stale cleanup", () => {
  it.effect("fails old pending and running scans and leaves recent and completed scans", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const oldPending = yield* pendingScan((yield* website("a.example")).id);
      const oldRunning = yield* pendingScan((yield* website("b.example")).id);
      yield* scanning.markRunning(oldRunning.id);
      yield* rankedWebsite("done.example", 50, 0);
      yield* TestClock.setTime(600_000);
      const recent = yield* pendingScan((yield* website("c.example")).id);
      const candidates = yield* scanning.staleScans();
      expect(
        Arr.sort(
          Arr.map(candidates, (scan) => scan.id),
          Order.String,
        ),
      ).toEqual(Arr.sort([oldPending.id, oldRunning.id], Order.String));
      for (const candidate of candidates) {
        expect(Option.isSome(yield* scanning.failStaleScan(candidate))).toBe(true);
      }
      expect(Option.isNone(yield* scanning.failStaleScan(recent))).toBe(true);
      expect(Option.getOrThrow(yield* scanning.getScan(recent.id)).status).toBe("pending");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lets only one of two sweeps with the same read claim a pending scan", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const scan = yield* pendingScan((yield* website("a.example")).id);
      yield* TestClock.setTime(120_000);
      const claimed = Option.getOrThrow(yield* scanning.claimRepair(scan));
      expect(claimed).toEqual({ ...scan, updated_at: 120_000 });
      yield* TestClock.setTime(180_000);
      expect(Option.isNone(yield* scanning.claimRepair(scan))).toBe(true);
      expect(Option.getOrThrow(yield* scanning.getScan(scan.id))).toEqual(claimed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("reads the next page of candidates after a cursor", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const ids: Array<string> = [];
      for (const domain of ["a.example", "b.example", "c.example"]) {
        ids.push((yield* pendingScan((yield* website(domain)).id)).id);
        yield* TestClock.adjust(1);
      }
      yield* TestClock.setTime(600_000);
      const first = yield* scanning.staleScans({ limit: 2 });
      const last = Option.getOrThrow(Arr.last(first));
      const next = yield* scanning.staleScans({
        limit: 2,
        after: { updatedAt: last.updated_at, id: last.id },
      });
      expect(Arr.map([...first, ...next], (scan) => scan.id)).toEqual(ids);
    }).pipe(Effect.provide(layer)),
  );

  // The cleanup read a candidate, then the worker started it fresh. The cleanup write changes nothing.
  it.effect("a fresh worker start after candidate selection wins", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const scan = yield* pendingScan((yield* website("a.example")).id);
      yield* TestClock.setTime(600_000);
      const candidate = Option.getOrThrow(Arr.head(yield* scanning.staleScans()));
      yield* scanning.markRunning(scan.id);
      expect(Option.isNone(yield* scanning.failStaleScan(candidate))).toBe(true);
      expect(Option.getOrThrow(yield* scanning.getScan(scan.id)).status).toBe("running");
    }).pipe(Effect.provide(layer)),
  );
});

describe("Scanning reads", () => {
  it.effect("keeps the public history domain-bound, completed-only and bounded", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const site = yield* website("a.example");
      for (const index of Arr.range(1, 3)) {
        yield* completedScan(site.id, { score: index * 10, at: index * 10 * HOUR });
      }
      yield* pendingScan(site.id);
      yield* rankedWebsite("b.example", 99, 1_000);
      const history = yield* scanning.publicScanHistory("a.example", 2);
      expect(Arr.map(history, (entry) => entry.ranking_overall_score)).toEqual([30, 20]);
      expect((yield* scanning.publicScanHistory("a.example")).length).toBe(3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("binds a public scan to its domain", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const { scan } = yield* rankedWebsite("a.example", 50, 1_000);
      yield* website("b.example");
      expect(
        Option.isSome(yield* scanning.scanForDomain("a.example", scan.id, { completedOnly: true })),
      ).toBe(true);
      expect(
        Option.isNone(yield* scanning.scanForDomain("b.example", scan.id, { completedOnly: true })),
      ).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives the newest completed site result, also when a newer scan is active", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const { website: site } = yield* rankedWebsite("a.example", 64, 1_000);
      const newest = yield* completedScan(site.id, { score: 78, at: 5 * HOUR });
      yield* TestClock.setTime(10 * HOUR);
      yield* pendingScan(site.id);
      expect(Option.getOrThrow(yield* scanning.latestSiteResult("a.example"))).toMatchObject({
        scan_id: newest.id,
        domain: "a.example",
        url: site.url,
        completed_at: 5 * HOUR,
        ranking_overall_score: 78,
        ranking_letter_grade: "B",
      });
      yield* website("b.example");
      expect(Option.isNone(yield* scanning.latestSiteResult("b.example"))).toBe(true);
      expect(Option.isNone(yield* scanning.latestSiteResult("none.example"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("hides a scan that is not completed from a public read", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const scan = yield* pendingScan((yield* website("a.example")).id);
      const found = (completedOnly: boolean) =>
        Effect.map(scanning.scanForDomain("a.example", scan.id, { completedOnly }), Option.isSome);
      expect([yield* found(true), yield* found(false)]).toEqual([false, true]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives the latest scan and the headline by domain", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const { website: site, scan } = yield* rankedWebsite("a.example", 64, 1_000);
      expect(Option.getOrThrow(yield* scanning.latestScanHeadlineByDomain("a.example"))).toEqual({
        status: "completed",
        overallScore: 64,
        letterGrade: "C",
      });
      expect(Option.getOrNull(yield* scanning.latestCompletedScanIdByDomain("a.example"))).toBe(
        scan.id,
      );
      yield* TestClock.setTime(10 * HOUR);
      const pending = yield* pendingScan(site.id);
      expect(Option.getOrThrow(yield* scanning.latestScanByDomain("a.example")).id).toBe(
        pending.id,
      );
      expect(Option.isNone(yield* scanning.latestCompletedScanIdByDomain("a.example"))).toBe(true);
      expect(
        Option.getOrThrow(yield* scanning.latestScanHeadlineByDomain("a.example")).overallScore,
      ).toBeNull();
      expect(Option.isNone(yield* scanning.latestScanByDomain("none.example"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists seeded domains whose newest scan is ranked, in rank order", () =>
    Effect.gen(function* () {
      yield* rankedWebsite("second.example", 50, 1_000, { rankNl: 2 });
      yield* rankedWebsite("first.example", 60, 2_000, { rankNl: 1 });
      const { website: busy } = yield* rankedWebsite("busy.example", 60, 1_000, { rankNl: 3 });
      yield* TestClock.setTime(10 * HOUR);
      yield* pendingScan(busy.id);
      const scanning = yield* Scanning;
      expect(yield* scanning.sitemapDomains).toEqual([
        { domain: "first.example", completed_at: 2_000 },
        { domain: "second.example", completed_at: 1_000 },
      ]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Scanning reports", () => {
  it.effect("gives two leads separate requests and returns one request for a duplicate", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const leads = yield* Leads;
      const { scan } = yield* rankedWebsite("a.example", 50, 1_000);
      const one = (yield* leads.findOrCreate({ email: "one@example.com" })).lead;
      const two = (yield* leads.findOrCreate({ email: "two@example.com" })).lead;
      const first = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: one.id,
        locale: "en",
      });
      const duplicate = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: one.id,
        locale: "nl",
      });
      const other = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: two.id,
        locale: "nl",
      });
      expect(duplicate.id).toBe(first.id);
      expect(duplicate.locale).toBe("en");
      expect(first.site).toBe("isagentready");
      const audit = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: two.id,
        locale: "nl",
        site: "webmcpaudit",
      });
      // The request of the lead exists: it keeps the site of the first request.
      expect(audit.site).toBe("isagentready");
      expect(other.id).not.toBe(first.id);
      const legacy = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: one.id,
        locale: "nl",
        updatePendingLocale: true,
      });
      expect(legacy.locale).toBe("nl");
      expect(
        Arr.map(yield* scanning.pendingReportRequests(one.id), (request) => request.id),
      ).toEqual([first.id]);
      expect(Option.getOrThrow(yield* scanning.getScan(scan.id)).lead_id).toBeNull();
    }).pipe(Effect.provide(layer)),
  );

  it.effect("completes a request once, and a repeated step returns the first report", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const leads = yield* Leads;
      const { scan } = yield* rankedWebsite("a.example", 50, 1_000);
      const lead = (yield* leads.findOrCreate({ email: "one@example.com" })).lead;
      const request = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: lead.id,
        locale: "en",
      });
      const first = Option.getOrThrow(
        yield* scanning.completeReportRequest(request.id, {
          filePath: "reports/a.pdf",
          fileSizeBytes: 10,
        }),
      );
      const again = Option.getOrThrow(
        yield* scanning.completeReportRequest(request.id, {
          filePath: "reports/b.pdf",
          fileSizeBytes: 20,
        }),
      );
      expect(first.request.status).toBe("completed");
      expect(again.report.id).toBe(first.report.id);
      expect(again.report.file_path).toBe("reports/a.pdf");
      expect(
        Option.isNone(
          yield* scanning.completeReportRequest("00000000-0000-4000-8000-000000000000", {
            filePath: "x",
            fileSizeBytes: null,
          }),
        ),
      ).toBe(true);
      yield* scanning.incrementDownloadCount(first.report.id);
      yield* scanning.incrementDownloadCount(first.report.id);
      expect(Option.getOrThrow(yield* scanning.getReport(first.report.id)).download_count).toBe(2);
    }).pipe(Effect.provide(layer)),
  );

  // A retried e-mail step must not send the report e-mail a second time.
  it.effect("claims the report e-mail once, and again only after the resend interval", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const leads = yield* Leads;
      const { scan } = yield* rankedWebsite("a.example", 50, 1_000);
      const lead = (yield* leads.findOrCreate({ email: "one@example.com" })).lead;
      const request = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: lead.id,
        locale: "en",
      });
      expect(yield* scanning.claimReportEmail(request.id)).toBe(false);
      yield* scanning.completeReportRequest(request.id, {
        filePath: "reports/a.pdf",
        fileSizeBytes: 10,
      });
      const claims = yield* Effect.all(
        [scanning.claimReportEmail(request.id), scanning.claimReportEmail(request.id)],
        { concurrency: 2 },
      );
      expect(Arr.filter(claims, Boolean)).toHaveLength(1);
      yield* TestClock.adjust(59_000);
      expect(yield* scanning.claimReportEmail(request.id, { resendAfterMs: 60_000 })).toBe(false);
      yield* TestClock.adjust(1_000);
      expect(yield* scanning.claimReportEmail(request.id, { resendAfterMs: 60_000 })).toBe(true);
      const at = (yield* scanning.getReportRequest(request.id)).pipe(
        Option.getOrThrow,
      ).email_sent_at;
      expect(yield* scanning.claimReportEmail(request.id, { deliveryAt: at ?? -1 })).toBe(true);
      expect(yield* scanning.claimReportEmail(request.id, { deliveryAt: (at ?? 0) - 1 })).toBe(
        false,
      );
      expect(yield* scanning.claimReportEmail(request.id)).toBe(false);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a report e-mail with a delivery time in the future or below zero", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const { scan } = yield* rankedWebsite("a.example", 50, 1_000);
      const { lead } = yield* (yield* Leads).findOrCreate({ email: "one@example.com" });
      const { id } = yield* scanning.requestReport({
        scanId: scan.id,
        leadId: lead.id,
        locale: "en",
      });
      yield* scanning.completeReportRequest(id, { filePath: "reports/a.pdf", fileSizeBytes: 10 });
      expect(yield* scanning.claimReportEmail(id, { deliveryAt: 1_001 })).toBe(false);
      expect(yield* scanning.claimReportEmail(id, { deliveryAt: -1 })).toBe(false);
      expect(yield* scanning.claimReportEmail(id, { deliveryAt: 1_000 })).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "advances attempt on a failed request up to MAX_REPORT_ATTEMPTS and keeps pending attempt",
    () =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const leads = yield* Leads;
        const { scan } = yield* rankedWebsite("retry.example", 50, 1_000);
        const { lead } = yield* leads.findOrCreate({ email: "retry@example.com" });

        const first = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: lead.id,
          locale: "en",
        });
        expect(MAX_REPORT_ATTEMPTS).toBe(3);
        expect([first.attempt, first.failed_at, first.failure_reason]).toEqual([1, null, null]);
        expect(reportRequestState(first)).toBe("pending");

        // A pending request without failure keeps its attempt on the next requestReport.
        const stillPending = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: lead.id,
          locale: "en",
        });
        expect([stillPending.attempt, stillPending.failed_at, stillPending.failure_reason]).toEqual(
          [1, null, null],
        );

        // Failure 1 -> next requestReport advances to attempt 2 and clears failure fields.
        yield* TestClock.setTime(2_000);
        expect(yield* scanning.failReportRequest(first.id, 1, "no_slot")).toBe(true);
        const second = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: lead.id,
          locale: "en",
        });
        expect([second.attempt, second.failed_at, second.failure_reason]).toEqual([2, null, null]);

        // Failure 2 -> next requestReport advances to attempt 3 and clears failure fields.
        yield* TestClock.setTime(3_000);
        expect(yield* scanning.failReportRequest(first.id, 2, "render_failed")).toBe(true);
        const third = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: lead.id,
          locale: "en",
        });
        expect([third.attempt, third.failed_at, third.failure_reason]).toEqual([3, null, null]);

        // Failure 3 -> 4th requestReport changes nothing.
        yield* TestClock.setTime(4_000);
        expect(yield* scanning.failReportRequest(first.id, 3, "no_report")).toBe(true);
        const fourth = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: lead.id,
          locale: "en",
        });
        expect([fourth.attempt, fourth.failed_at, fourth.failure_reason]).toEqual([
          3,
          4_000,
          "no_report",
        ]);
        expect(reportRequestState(fourth)).toBe("failed");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "failReportRequest sets failure fields only when pending, attempt matches, and failed_at is null",
    () =>
      Effect.gen(function* () {
        const scanning = yield* Scanning;
        const leads = yield* Leads;
        const { scan } = yield* rankedWebsite("guard.example", 50, 1_000);
        const { lead } = yield* leads.findOrCreate({ email: "guard@example.com" });
        const request = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: lead.id,
          locale: "en",
        });

        // Wrong attempt does nothing.
        yield* TestClock.setTime(2_000);
        expect(yield* scanning.failReportRequest(request.id, 2, "no_slot")).toBe(false);
        const afterWrongAttempt = Option.getOrThrow(yield* scanning.getReportRequest(request.id));
        expect([afterWrongAttempt.failed_at, afterWrongAttempt.failure_reason]).toEqual([
          null,
          null,
        ]);

        // Matching attempt records failure once.
        expect(yield* scanning.failReportRequest(request.id, 1, "render_failed")).toBe(true);
        // Second failure while failed_at is already set does nothing.
        yield* TestClock.setTime(3_000);
        expect(yield* scanning.failReportRequest(request.id, 1, "no_slot")).toBe(false);
        const afterDoubleFail = Option.getOrThrow(yield* scanning.getReportRequest(request.id));
        expect([afterDoubleFail.failed_at, afterDoubleFail.failure_reason]).toEqual([
          2_000,
          "render_failed",
        ]);

        // Completed request cannot be failed.
        const secondLead = (yield* leads.findOrCreate({ email: "done@example.com" })).lead;
        const doneReq = yield* scanning.requestReport({
          scanId: scan.id,
          leadId: secondLead.id,
          locale: "en",
        });
        yield* scanning.completeReportRequest(doneReq.id, {
          filePath: "reports/done.pdf",
          fileSizeBytes: 10,
        });
        expect(yield* scanning.failReportRequest(doneReq.id, 1, "workflow_failed")).toBe(false);
        const afterComplete = Option.getOrThrow(yield* scanning.getReportRequest(doneReq.id));
        expect([
          afterComplete.status,
          afterComplete.failed_at,
          afterComplete.failure_reason,
        ]).toEqual(["completed", null, null]);
        expect(reportRequestState(afterComplete)).toBe("completed");
      }).pipe(Effect.provide(layer)),
  );
});

describe("Scanning query plans", () => {
  const log: Array<RecordedStatement> = [];
  const recordingLayer = Scanning.layer.pipe(
    Layer.provideMerge(Layer.merge(recordingSqliteTestLayer(log), SecureRandom.layerWebCrypto)),
  );

  // The cron sweep reads only the active scans, not the stored history.
  it.effect("reads stale scans from the partial index of active scans", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const sql = yield* SqlClient.SqlClient;
      yield* scanning.staleScans();
      yield* scanning.staleScans({ after: { updatedAt: 1, id: "scan" } });
      const sweeps = Arr.filter(log, (entry) => Str.startsWith("SELECT * FROM scans")(entry.sql));
      expect(sweeps).toHaveLength(2);
      for (const sweep of sweeps) {
        const plan = yield* sql.unsafe<{ readonly detail: string }>(
          `EXPLAIN QUERY PLAN ${sweep.sql}`,
          sweep.params,
        );
        const details = Arr.map(plan, (step) => step.detail);
        expect(details).toContainEqual(expect.stringContaining("scans_active_index"));
      }
    }).pipe(Effect.provide(recordingLayer)),
  );

  // Each read of a pending scan asks for the queue position.
  it.effect("reads the queue position from the partial index of active scans", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const sql = yield* SqlClient.SqlClient;
      yield* scanning.queuePosition("scan");
      const count = Option.getOrThrow(
        Arr.findLast(log, (entry) => Str.startsWith("SELECT count(*) AS n FROM scans")(entry.sql)),
      );
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${count.sql}`,
        count.params,
      );
      const details = Arr.map(plan, (step) => step.detail);
      expect(details).toContainEqual(expect.stringContaining("scans_active_index (status=?)"));
      expect(Arr.filter(details, Str.startsWith("SCAN"))).toEqual([]);
    }).pipe(Effect.provide(recordingLayer)),
  );
});
