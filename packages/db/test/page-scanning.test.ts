import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { PageScanning, type PageScanResult } from "../src/PageScanning.ts";
import type { PageScanRow, PageTargetRow } from "../src/Rows.ts";
import { Scanning } from "../src/Scanning.ts";
import { pendingScan, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";
import { type RecordedStatement, recordingSqliteTestLayer } from "./support/sqlite-client.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";

const layer = withDatabase(Layer.merge(PageScanning.layer, Scanning.layer));
const version = { methodologyVersion: "2027-01" };
const HOUR = 3_600_000;
const digest = new Uint8Array(32).fill(7);
const scored: PageScanResult = { outcome: "scored", pageScore: 64 };

/** The input of a page target on the `https://` origin of a domain. */
const page = (domain: string, path = "/docs/", scheme = "https") => ({
  domain,
  origin: `${scheme}://${domain}`,
  path,
});

/** The target of a path on the `https://` origin of a domain. */
const target = (domain: string, path = "/docs/") =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    return yield* pageScanning.findOrCreateTarget(page(domain, path));
  });

/** A new pending page scan of a target. */
const pendingPageScan = (targetId: string) =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    const row = yield* Effect.flatten(
      Effect.map(pageScanning.getTarget(targetId), Effect.fromOption),
    ).pipe(Effect.orDie);
    const [created] = yield* pageScanning.createScans([{ kind: "new", page: row }], version);
    return yield* Effect.fromOption(Option.fromNullishOr(created?.scan)).pipe(Effect.orDie);
  });

/** A completed page scan. The test clock moves to `at` before the scan starts. */
const completedPageScan = (targetId: string, at: number, result: PageScanResult = scored) =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    yield* TestClock.setTime(at);
    const scan = yield* pendingPageScan(targetId);
    yield* pageScanning.markRunning(scan.id);
    const completed = yield* pageScanning.completeScan({
      scanId: scan.id,
      result,
      documentSha256: digest,
    });
    return yield* Effect.fromOption(completed).pipe(Effect.orDie);
  });

const count = (table: "websites" | "scans" | "page_scans" | "page_targets") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT count(*) AS n FROM ${sql(table)}`;
    return rows[0]?.["n"];
  });

describe("PageScanning targets", () => {
  it.effect("finds or creates one target per origin and path, and creates no website", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const results = yield* Effect.all(
        [
          pageScanning.findOrCreateTarget(page("a.example")),
          pageScanning.findOrCreateTarget(page("a.example")),
        ],
        { concurrency: 2 },
      );
      expect(results[1].id).toBe(results[0].id);
      expect(results[0]).toMatchObject({
        domain: "a.example",
        origin: "https://a.example",
        path: "/docs/",
        last_scanned_at: null,
      });
      const slashless = yield* pageScanning.findOrCreateTarget(page("a.example", "/docs"));
      const plain = yield* pageScanning.findOrCreateTarget(page("a.example", "/docs/", "http"));
      expect(new Set([results[0].id, slashless.id, plain.id]).size).toBe(3);
      expect(yield* count("page_targets")).toBe(3);
      expect(yield* count("websites")).toBe(0);
      expect(Option.isSome(yield* pageScanning.getTarget(plain.id))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("finds the targets of a domain and a path, the newest scanned first", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const secure = yield* target("a.example");
      const plain = yield* pageScanning.findOrCreateTarget(page("a.example", "/docs/", "http"));
      const ids = (rows: ReadonlyArray<PageTargetRow>) => Arr.map(rows, (row) => row.id);
      expect(ids(yield* pageScanning.targetsByDomain("a.example", "/docs/"))).toEqual([
        secure.id,
        plain.id,
      ]);
      yield* completedPageScan(plain.id, 5_000);
      expect(ids(yield* pageScanning.targetsByDomain("a.example", "/docs/"))).toEqual([
        plain.id,
        secure.id,
      ]);
      expect(yield* pageScanning.targetsByDomain("a.example", "/blog/")).toEqual([]);
      expect(yield* pageScanning.targetsByDomain("b.example", "/docs/")).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rejects a bad path and an origin of another domain", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const refused = (input: ReturnType<typeof page>) =>
        Effect.map(Effect.flip(pageScanning.findOrCreateTarget(input)), (error) => error._tag);
      expect(yield* refused(page("a.example", "docs/"))).toBe("@isagentready/db/DatabaseError");
      // 1024 bytes pass. The limit counts bytes, so 513 two-byte characters fail.
      yield* pageScanning.findOrCreateTarget(page("a.example", `/${Str.repeat("a", 1023)}`));
      expect(yield* refused(page("a.example", `/${Str.repeat("é", 512)}`))).toBe(
        "@isagentready/db/DatabaseError",
      );
      expect(yield* refused({ domain: "a.example", origin: "https://b.example", path: "/" })).toBe(
        "@isagentready/db/DatabaseError",
      );
      expect(yield* refused(page("a.example", "/", "ftp"))).toBe("@isagentready/db/DatabaseError");
      expect(yield* refused({ domain: "a.example", origin: "https://a.example/", path: "/" })).toBe(
        "@isagentready/db/DatabaseError",
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning.createScans", () => {
  it.effect("creates a pending page scan and writes no site scan", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      const scan = yield* pendingPageScan(row.id);
      expect(scan.status).toBe("pending");
      expect(scan.methodology_version).toBe("2027-01");
      expect(scan.target_id).toBe(row.id);
      expect(yield* count("scans")).toBe(0);
      const detail = Option.getOrThrow(yield* pageScanning.getScanDetail(scan.id));
      expect(detail.target).toEqual(row);
      expect(Option.isNone(yield* pageScanning.getScanDetail("missing"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  // Two requests for one target race. The first batch wins; the second fails as a whole.
  it.effect("lets only one of two racing batches create the page scan", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("race.example");
      const results = yield* Effect.all(
        [
          Effect.result(pageScanning.createScans([{ kind: "new", page: row }], version)),
          Effect.result(pageScanning.createScans([{ kind: "new", page: row }], version)),
        ],
        { concurrency: 2 },
      );
      expect(Arr.filter(results, (result) => result._tag === "Success")).toHaveLength(1);
      expect(
        Arr.map(
          Arr.filter(results, (result) => result._tag === "Failure"),
          (result) => (result._tag === "Failure" ? result.failure._tag : ""),
        ),
      ).toEqual(["@isagentready/db/BatchConflict"]);
      expect(yield* count("page_scans")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps one active page scan per target, also without the plan guard", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const row = yield* target("a.example");
      yield* pendingPageScan(row.id);
      const error = yield* Effect.flip(
        sql`INSERT INTO page_scans (id, target_id, status, methodology_version, inserted_at, updated_at)
            VALUES ('second', ${row.id}, 'running', '2027-01', 1, 1)`,
      );
      expect(error.message).toMatch(/UNIQUE/u);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rejects a new page scan inside the cooldown of its target, and allows it after", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      const done = yield* completedPageScan(row.id, 10 * HOUR);

      yield* TestClock.setTime(10 * HOUR + HOUR - 1);
      const recent = yield* pageScanning.activeOrRecentScan(row.id);
      expect(Option.map(recent, (scan) => scan.id)).toEqual(Option.some(done.id));
      const cooldown = yield* Effect.flip(
        pageScanning.createScans([{ kind: "new", page: row }], version),
      );
      expect(cooldown._tag).toBe("@isagentready/db/BatchConflict");

      // The cooldown key is the target: another path of the domain can start.
      const other = yield* target("a.example", "/blog/");
      expect(yield* pageScanning.createScans([{ kind: "new", page: other }], version)).toHaveLength(
        1,
      );

      yield* TestClock.setTime(10 * HOUR + HOUR + 1);
      expect(Option.isNone(yield* pageScanning.activeOrRecentScan(row.id))).toBe(true);
      expect(yield* pageScanning.createScans([{ kind: "new", page: row }], version)).toHaveLength(
        1,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives the active page scan before a recent one", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      yield* completedPageScan(row.id, HOUR);
      yield* TestClock.adjust(1_000);
      const [created] = yield* pageScanning.createScans([{ kind: "new", page: row }], {
        ...version,
        cooldownMs: 0,
      });
      const found = yield* pageScanning.activeOrRecentScan(row.id);
      expect(Option.map(found, (scan) => scan.id)).toEqual(Option.fromNullishOr(created?.scan.id));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not start a cooldown after a failed or canceled page scan", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      const failed = yield* pendingPageScan(row.id);
      yield* pageScanning.failScan(failed.id, "Runner failed");
      const canceled = yield* pendingPageScan(row.id);
      yield* pageScanning.cancelScan(canceled.id);
      expect(Option.isNone(yield* pageScanning.activeOrRecentScan(row.id))).toBe(true);
      expect(yield* pendingPageScan(row.id)).toMatchObject({ status: "pending" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("runs independently of the site scans of the same website", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const home = yield* website("a.example");
      const row = yield* target("a.example");
      const site = yield* pendingScan(home.id);
      const pageScan = yield* pendingPageScan(row.id);
      expect(pageScan.status).toBe("pending");
      expect(Option.map(yield* scanning.activeOrRecentScan(home.id), (scan) => scan.id)).toEqual(
        Option.some(site.id),
      );
      // A page scan id is not a site scan, and the reverse.
      expect(Option.isNone(yield* scanning.getScan(pageScan.id))).toBe(true);
      expect(Option.isNone(yield* (yield* PageScanning).getScan(site.id))).toBe(true);
      expect(yield* count("websites")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "replaces an orphan active page scan atomically, and fails when the orphan moved on",
    () =>
      Effect.gen(function* () {
        const pageScanning = yield* PageScanning;
        const row = yield* target("a.example");
        const orphan = yield* pendingPageScan(row.id);
        const [replacement] = yield* pageScanning.createScans(
          [{ kind: "replace", targetId: row.id, orphan }],
          version,
        );
        expect(replacement?.scan.status).toBe("pending");
        const old = Option.getOrThrow(yield* pageScanning.getScan(orphan.id));
        expect(old.status).toBe("failed");
        expect(old.error_message).toBe("Scan had no executable background job and was replaced.");

        const again = yield* Effect.flip(
          pageScanning.createScans([{ kind: "replace", targetId: row.id, orphan }], version),
        );
        expect(again._tag).toBe("@isagentready/db/BatchConflict");
        expect(
          Option.getOrThrow(yield* pageScanning.getScan(replacement?.scan.id ?? "")).status,
        ).toBe("pending");
      }).pipe(Effect.provide(layer)),
  );

  // The sweep read the orphan as pending, then its workflow marked it running.
  it.effect("does not replace an orphan that changed after the read", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      yield* TestClock.setTime(1_000);
      const orphan = yield* pendingPageScan(row.id);
      yield* TestClock.setTime(90_000);
      const resumed = Option.getOrThrow(yield* pageScanning.markRunning(orphan.id));
      yield* TestClock.setTime(90_001);
      const error = yield* Effect.flip(
        pageScanning.createScans([{ kind: "replace", targetId: row.id, orphan }], version),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* pageScanning.getScan(orphan.id))).toEqual(resumed);
      expect(yield* count("page_scans")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("creates a missing target and its page scan in one batch, with the given id", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TRIGGER refuse_page_scans BEFORE INSERT ON page_scans
        BEGIN SELECT RAISE(ABORT, 'test'); END`;
      const create = pageScanning.createScans(
        [{ kind: "new", id: "scan-1", page: page("a.example") }],
        version,
      );
      expect((yield* Effect.flip(create))._tag).toBe("@isagentready/db/DatabaseError");
      expect(yield* count("page_targets")).toBe(0);

      yield* sql`DROP TRIGGER refuse_page_scans`;
      const created = yield* create;
      expect(created).toMatchObject([
        { scan: { id: "scan-1" }, target: { origin: "https://a.example", path: "/docs/" } },
      ]);
      expect(created[0]?.scan.target_id).toBe(created[0]?.target.id);
      // A second request that also found no target loses against the active page scan.
      const second = yield* Effect.flip(
        pageScanning.createScans([{ kind: "new", page: page("a.example") }], version),
      );
      expect(second._tag).toBe("@isagentready/db/BatchConflict");
      expect(yield* count("page_targets")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives each plan its own page scan and target, in the order of the plans", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const created = yield* pageScanning.createScans(
        [
          { kind: "new", id: "scan-2", page: page("a.example", "/two/") },
          { kind: "new", id: "scan-1", page: page("a.example", "/one/") },
        ],
        version,
      );
      expect(Arr.map(created, ({ scan, target: row }) => [scan.id, row.path])).toEqual([
        ["scan-2", "/two/"],
        ["scan-1", "/one/"],
      ]);
      expect(Arr.map(created, ({ scan }) => scan.target_id)).toEqual(
        Arr.map(created, ({ target: row }) => row.id),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("rolls back every page scan of a batch when one plan fails", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const sql = yield* SqlClient.SqlClient;
      const free = yield* target("a.example");
      const busy = yield* target("b.example");
      yield* pendingPageScan(busy.id);
      const error = yield* Effect.flip(
        pageScanning.createScans(
          [
            { kind: "new", page: free },
            { kind: "new", page: busy },
          ],
          version,
        ),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      const rows = yield* sql`SELECT count(*) AS n FROM page_scans WHERE target_id = ${free.id}`;
      expect(rows[0]?.["n"]).toBe(0);
    }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning lifecycle", () => {
  it.effect("runs, completes and records the outcome, the duration and the target time", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      yield* TestClock.setTime(1_000);
      const scan = yield* pendingPageScan(row.id);
      yield* TestClock.setTime(2_000);
      const running = Option.getOrThrow(yield* pageScanning.markRunning(scan.id));
      expect(running.started_at).toBe(2_000);
      expect(yield* pageScanning.isRunning(scan.id)).toBe(true);
      yield* TestClock.setTime(9_000);
      const completed = Option.getOrThrow(
        yield* pageScanning.completeScan({
          scanId: scan.id,
          result: scored,
          documentSha256: digest,
          completedAt: 8_000,
        }),
      );
      expect(completed).toMatchObject({
        status: "completed",
        outcome: "scored",
        page_score: 64,
        completed_at: 8_000,
        updated_at: 9_000,
        scan_duration_ms: 6_000,
      });
      expect(completed.document_sha256).toEqual(digest);
      expect(yield* pageScanning.isRunning(scan.id)).toBe(false);
      expect(Option.getOrThrow(yield* pageScanning.getTarget(row.id)).last_scanned_at).toBe(8_000);
      expect(yield* count("scans")).toBe(0);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stores a page scan that is not measurable without a page score", () =>
    Effect.gen(function* () {
      const row = yield* target("a.example");
      const done = yield* completedPageScan(row.id, 5_000, {
        outcome: "not_measurable",
        pageScore: null,
      });
      expect(done).toMatchObject({ outcome: "not_measurable", page_score: null });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("enforces the outcome and the document of a completed page scan in the schema", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const row = yield* target("a.example");
      const scan = yield* pendingPageScan(row.id);
      const noDocument = yield* Effect.flip(
        sql`UPDATE page_scans SET status = 'completed', outcome = 'scored' WHERE id = ${scan.id}`,
      );
      expect(noDocument.message).toMatch(/CHECK/u);
      const noOutcome = yield* Effect.flip(
        sql`UPDATE page_scans SET status = 'completed', document_sha256 = ${digest} WHERE id = ${scan.id}`,
      );
      expect(noOutcome.message).toMatch(/CHECK/u);
      const scoreWithoutScored = yield* Effect.flip(
        sql`UPDATE page_scans SET outcome = 'incomplete', page_score = 10 WHERE id = ${scan.id}`,
      );
      expect(scoreWithoutScored.message).toMatch(/CHECK/u);
      const scoreWithoutOutcome = yield* Effect.flip(
        sql`UPDATE page_scans SET outcome = NULL, page_score = 70 WHERE id = ${scan.id}`,
      );
      expect(scoreWithoutOutcome.message).toMatch(/CHECK/u);
      const scoredWithoutScore = yield* Effect.flip(
        sql`UPDATE page_scans SET outcome = 'scored', page_score = NULL WHERE id = ${scan.id}`,
      );
      expect(scoredWithoutScore.message).toMatch(/CHECK/u);
      const badScore = yield* Effect.flip(
        sql`UPDATE page_scans SET outcome = 'scored', page_score = 101 WHERE id = ${scan.id}`,
      );
      expect(badScore.message).toMatch(/CHECK/u);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("never changes a page scan after a terminal state", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      const done = yield* completedPageScan(row.id, 5_000);
      yield* TestClock.setTime(6_000);
      expect(Option.isNone(yield* pageScanning.markRunning(done.id))).toBe(true);
      expect(Option.isNone(yield* pageScanning.failScan(done.id, "late"))).toBe(true);
      expect(Option.isNone(yield* pageScanning.cancelScan(done.id))).toBe(true);
      expect(Option.isNone(yield* pageScanning.failStaleScan(done, 0))).toBe(true);
      expect(
        Option.isNone(
          yield* pageScanning.completeScan({
            scanId: done.id,
            result: { outcome: "incomplete", pageScore: null },
            documentSha256: new Uint8Array(32).fill(9),
          }),
        ),
      ).toBe(true);
      expect(Option.getOrThrow(yield* pageScanning.getScan(done.id))).toEqual(done);

      // A late completion of a canceled page scan changes neither the scan nor the target.
      yield* TestClock.setTime(10 * HOUR);
      const canceled = yield* pendingPageScan(row.id);
      const after = Option.getOrThrow(yield* pageScanning.cancelScan(canceled.id));
      expect(after.status).toBe("canceled");
      expect(
        Option.isNone(
          yield* pageScanning.completeScan({
            scanId: canceled.id,
            result: scored,
            documentSha256: digest,
          }),
        ),
      ).toBe(true);
      expect(Option.getOrThrow(yield* pageScanning.getScan(canceled.id))).toEqual(after);
      expect(Option.getOrThrow(yield* pageScanning.getTarget(row.id)).last_scanned_at).toBe(5_000);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the document checksum of a completed page scan immutable", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const row = yield* target("a.example");
      const done = yield* completedPageScan(row.id, 5_000);
      const error = yield* Effect.flip(
        sql`UPDATE page_scans SET document_sha256 = ${new Uint8Array(32).fill(1)} WHERE id = ${done.id}`,
      );
      expect(error.message).toMatch(/page scan documents are immutable/u);
      const cleared = yield* Effect.flip(
        sql`UPDATE page_scans SET document_sha256 = NULL WHERE id = ${done.id}`,
      );
      expect(cleared.message).toMatch(/page scan documents are immutable/u);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("records the failure message and the duration of a failed page scan", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      yield* TestClock.setTime(1_000);
      const scan = yield* pendingPageScan(row.id);
      yield* pageScanning.markRunning(scan.id);
      yield* TestClock.setTime(4_000);
      const failed = Option.getOrThrow(yield* pageScanning.failScan(scan.id, "Runner failed"));
      expect(failed).toMatchObject({
        status: "failed",
        error_message: "Runner failed",
        completed_at: 4_000,
        scan_duration_ms: 3_000,
      });
      expect(Option.getOrThrow(yield* pageScanning.getTarget(row.id)).last_scanned_at).toBeNull();
    }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning stale scans", () => {
  it.effect("lists stale page scans in pages and fails a page scan only while it is stale", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const pending = yield* pendingPageScan((yield* target("a.example")).id);
      const started = yield* pendingPageScan((yield* target("b.example")).id);
      const running = Option.getOrThrow(yield* pageScanning.markRunning(started.id));
      yield* TestClock.setTime(1_000);
      const fresh = yield* pendingPageScan((yield* target("c.example")).id);

      yield* TestClock.setTime(1_000 + 300_000);
      const stale = yield* pageScanning.staleScans();
      expect(Arr.map(stale, (scan) => scan.id).sort()).toEqual([pending.id, running.id].sort());
      const [first] = yield* pageScanning.staleScans({ limit: 1 });
      const next = yield* pageScanning.staleScans({
        after: { updatedAt: first?.updated_at ?? 0, id: first?.id ?? "" },
      });
      expect(next).toHaveLength(1);
      expect(next[0]?.id).not.toBe(first?.id);

      // A short timeout makes the fresh scan a candidate. The default timeout keeps it.
      expect(
        Arr.map(yield* pageScanning.staleScans({ timeoutMs: 60_000 }), (scan) => scan.id),
      ).toContain(fresh.id);
      expect(Option.isNone(yield* pageScanning.failStaleScan(fresh))).toBe(true);

      const failed = Option.getOrThrow(yield* pageScanning.failStaleScan(running));
      expect(failed.status).toBe("failed");
      expect(failed.error_message).toBe(
        "Scan was stuck, timed out, and its background job was cancelled. Try again.",
      );
      expect(Option.isNone(yield* pageScanning.failStaleScan(running))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning repair", () => {
  it.effect("lets only one of two sweeps with the same read claim a pending page scan", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const scan = yield* pendingPageScan((yield* target("a.example")).id);
      yield* TestClock.setTime(120_000);
      const claimed = Option.getOrThrow(yield* pageScanning.claimRepair(scan));
      expect(claimed).toEqual({ ...scan, updated_at: 120_000 });
      yield* TestClock.setTime(180_000);
      expect(Option.isNone(yield* pageScanning.claimRepair(scan))).toBe(true);
      expect(Option.getOrThrow(yield* pageScanning.getScan(scan.id))).toEqual(claimed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("claims no page scan that runs or ended", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const scan = yield* pendingPageScan((yield* target("a.example")).id);
      const running = Option.getOrThrow(yield* pageScanning.markRunning(scan.id));
      expect(Option.isNone(yield* pageScanning.claimRepair(running))).toBe(true);
      const failed = Option.getOrThrow(yield* pageScanning.failScan(scan.id, "test"));
      expect(Option.isNone(yield* pageScanning.claimRepair(failed))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  // Two readers saw the pending page scan before the repair: another sweep and a request.
  it.effect("a claim rejects a stale failure and a replacement of an earlier read", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* target("a.example");
      const read = yield* pendingPageScan(row.id);
      // Past the stale timeout.
      yield* TestClock.setTime(600_000);
      const claimed = Option.getOrThrow(yield* pageScanning.claimRepair(read));
      expect(Option.isNone(yield* pageScanning.failStaleScan(read))).toBe(true);
      const error = yield* Effect.flip(
        pageScanning.createScans([{ kind: "replace", targetId: row.id, orphan: read }], version),
      );
      expect(error._tag).toBe("@isagentready/db/BatchConflict");
      expect(Option.getOrThrow(yield* pageScanning.getScan(read.id))).toEqual(claimed);
      // The row of the claim itself can still fail.
      expect(Option.isSome(yield* pageScanning.failStaleScan(claimed))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning.history", () => {
  it.effect(
    "lists the completed page scans of one target, newest first, with a bounded limit",
    () =>
      Effect.gen(function* () {
        const pageScanning = yield* PageScanning;
        const row = yield* target("a.example");
        const other = yield* target("b.example");
        yield* completedPageScan(other.id, HOUR);
        const completed: Array<PageScanRow> = [];
        for (const index of Arr.range(1, 3)) {
          completed.push(yield* completedPageScan(row.id, index * 2 * HOUR));
        }
        yield* TestClock.setTime(9 * HOUR);
        const failed = yield* pendingPageScan(row.id);
        yield* pageScanning.failScan(failed.id, "Runner failed");

        const entries = yield* pageScanning.history(row.id);
        expect(Arr.map(entries, (scan) => scan.id)).toEqual(
          Arr.map(Arr.reverse(completed), (scan) => scan.id),
        );
        expect(yield* pageScanning.history(row.id, 1)).toHaveLength(1);
        expect(yield* pageScanning.history(row.id, 0)).toHaveLength(3);
      }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning deletes", () => {
  it.effect("removes the page scans of a deleted target, and keeps the website", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* website("a.example");
      const row = yield* target("a.example");
      yield* completedPageScan(row.id, 5_000);
      yield* sql`DELETE FROM page_targets WHERE id = ${row.id}`;
      expect(yield* count("page_scans")).toBe(0);
      expect(yield* count("websites")).toBe(1);
    }).pipe(Effect.provide(layer)),
  );
});

describe("PageScanning query plans", () => {
  const log: Array<RecordedStatement> = [];
  const recordingLayer = Layer.merge(PageScanning.layer, Scanning.layer).pipe(
    Layer.provideMerge(Layer.merge(recordingSqliteTestLayer(log), SecureRandom.layerWebCrypto)),
  );

  /** The query plan of the newest recorded statement that starts with `prefix`. */
  const planOf = (prefix: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const statement = Option.getOrThrow(
        Arr.findLast(log, (entry) => Str.startsWith(prefix)(Str.trim(entry.sql))),
      );
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${statement.sql}`,
        statement.params,
      );
      return Arr.map(plan, (step) => step.detail);
    });

  it.effect("reads stale page scans from the partial index of active page scans", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      yield* pageScanning.staleScans();
      const details = yield* planOf("SELECT * FROM page_scans WHERE");
      expect(Arr.filter(details, (detail) => Str.startsWith("SCAN page_scans")(detail))).toEqual(
        [],
      );
      expect(details).toContainEqual(expect.stringContaining("page_scans_active_index"));
    }).pipe(Effect.provide(recordingLayer)),
  );

  // The cooldown reads only the active page scan and the completions after the
  // cooldown start, not the full history of the target.
  const activeRead = (details: ReadonlyArray<string>) =>
    expect(details).toContainEqual(
      expect.stringContaining("page_scans_target_active_unique (target_id=?)"),
    );
  const recentRead = (details: ReadonlyArray<string>) =>
    expect(details).toContainEqual(
      expect.stringContaining("page_scans_target_completed_index (target_id=? AND completed_at>?)"),
    );
  const noHistoryRead = (details: ReadonlyArray<string>) =>
    expect(Arr.filter(details, (detail) => Str.includes("inserted_at_index")(detail))).toEqual([]);

  it.effect("reads the active or recent page scan in two bounded index ranges", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      yield* pageScanning.activeOrRecentScan("target");
      const active = yield* planOf(
        "SELECT * FROM page_scans WHERE target_id = ? AND status IN ('pending', 'running') LIMIT 1",
      );
      activeRead(active);
      noHistoryRead(active);
      const recent = yield* planOf(
        "SELECT * FROM page_scans WHERE target_id = ? AND status = 'completed'",
      );
      recentRead(recent);
      noHistoryRead(recent);
      expect(Arr.filter(recent, (detail) => /TEMP B-TREE/u.test(detail))).toEqual([]);
    }).pipe(Effect.provide(recordingLayer)),
  );

  it.effect("checks the plan guard of a new page scan in two bounded index ranges", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      const row = yield* pageScanning.findOrCreateTarget(page("a.example"));
      yield* pageScanning.createScans([{ kind: "new", page: row }], version);
      const guard = yield* planOf("INSERT INTO page_scans");
      activeRead(guard);
      recentRead(guard);
      noHistoryRead(guard);
    }).pipe(Effect.provide(recordingLayer)),
  );

  it.effect("reads the history of a target in index order, without a sort", () =>
    Effect.gen(function* () {
      const pageScanning = yield* PageScanning;
      yield* pageScanning.history("target");
      const details = yield* planOf("SELECT * FROM page_scans WHERE target_id");
      expect(details).toContainEqual(expect.stringContaining("page_scans_target_completed_index"));
      expect(Arr.filter(details, (detail) => /TEMP B-TREE/u.test(detail))).toEqual([]);
    }).pipe(Effect.provide(recordingLayer)),
  );
});
