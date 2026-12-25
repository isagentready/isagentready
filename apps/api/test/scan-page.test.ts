/**
 * The scan page endpoints of the web app, in memory: the page data of each
 * scan state, the polling state, the URL check, the exports, the report
 * request and the limits.
 */
import { describe, expect, it } from "@effect/vitest";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { DatabaseError } from "@isagentready/db/Errors";
import { Rankings } from "@isagentready/db/Rankings";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { StoredScan } from "@isagentready/report/stored-scan";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { pendingScan, rankedWebsite } from "../../../packages/db/test/support/fixtures.ts";

import {
  currentScan,
  hostileScan,
  hostileText,
  olderScan,
} from "../../../packages/scan-page/test/fixtures.ts";
import { scan2027 } from "../../../packages/report/test/support/scan-2027.ts";
import { completedWorkflowScan, completeResult } from "./support/results.ts";
import { RequestQuota } from "../src/http/frame/rateLimit.ts";
import { scanPageLimits } from "../src/http/handlers/webReads.ts";
import { loadScanPage } from "../src/scanPage/load.ts";
import { requestReport } from "../src/scanPage/reportRequest.ts";
import { ReportDeliveryFailed, ReportMailer } from "../src/scanPage/services.ts";
import { ScanQuota } from "../src/scans/quota.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, nextTurn, type Recorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";

const services = (
  recorder: Recorder,
  open: Ref.Ref<boolean>,
  failMail: ReportDeliveryFailed | undefined,
) =>
  Layer.mergeAll(
    testServices(recorder, { failMail }),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(
  body: (recorder: Recorder) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
  options: { readonly failMail?: ReportDeliveryFailed } = {},
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body(recorder).pipe(Effect.provide(services(recorder, open, options.failMail)));
  });

const get = (path: string, ip = "198.51.100.7") =>
  serve(new Request(`${BASE}${path}`, { headers: { "cf-connecting-ip": ip } }));

const post = (path: string, body: Readonly<Record<string, string>>, ip = "198.51.100.7") =>
  serve(
    new Request(`${BASE}${path}`, {
      method: "POST",
      headers: { "cf-connecting-ip": ip, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    }),
  );

const json = (response: Response) => Effect.promise((): Promise<unknown> => response.json());

/** The R2 document of a stored scan. */
const documentOf = (stored: StoredScan) => ({
  scan: {
    id: stored.id,
    status: stored.status,
    overall_score: stored.overall_score,
    letter_grade: stored.letter_grade,
    methodology_version: stored.methodology_version,
    completed_at: stored.completed_at,
    score_components: stored.score_components,
    surface_classification: stored.surface_classification,
    profile_results: stored.profile_results,
    training_exposure: stored.training_exposure,
    waf_info: stored.waf_info,
  },
  categories: stored.categories,
});

/** A scan of the domain in a state. A completed scan stores the document of `stored`. */
const seedScan = (
  domain: string,
  state: "pending" | "running" | "completed" | "failed",
  stored: StoredScan = currentScan(),
  kind: "new" | "fresh" = "new",
) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const store = yield* ScanDocumentStore;
    const website = yield* scanning.findOrCreateWebsite({ url: `https://${domain}/`, domain });
    const [scan] = yield* scanning.createScans([{ kind, websiteId: website.id }], {
      methodologyVersion: stored.methodology_version ?? "2026-10-30",
    });
    const id = scan?.id ?? "";
    if (state === "pending") {
      return id;
    }
    yield* scanning.markRunning(id);
    if (state === "failed") {
      yield* scanning.failScan(id, "Domain not found. Check if the URL is correct.");
      return id;
    }
    if (state === "completed") {
      const written = yield* store.put(id, documentOf({ ...stored, id }));
      yield* scanning.completeScan({
        scanId: id,
        overallScore: stored.overall_score,
        letterGrade: "B",
        stableCoreScore: null,
        categories: [],
        ranking: {
          overallScore: stored.overall_score,
          letterGrade: "B",
          profileResults: null,
          v1ProfileResults: null,
          projectionVersion: 2,
        },
        documentSha256: written.sha256,
      });
    }
    return id;
  });

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

describe("GET /internal/web/scan-page", () => {
  /**
   * The page view without the fields that only the page has: the journey,
   * the profile filter, the score shares, the reason messages, the kind
   * of the code of each fix step and the bot protection.
   */
  const pageOnly: ReadonlySet<string> = new Set([
    "journey",
    "profile_checkpoints",
    "share",
    "points_lost",
    "reason",
    "code_kind",
    "bot_protection",
  ]);
  const publicPart = (view: unknown, parent = ""): Readonly<Record<string, unknown>> => {
    const strip = (value: unknown, key: string): unknown => {
      if (Arr.isArray(value)) {
        return Arr.map(value, (item) => strip(item, key));
      }
      return Predicate.isObject(value) ? publicPart(value, key) : value;
    };
    // `share` of a checkpoint and `reason` of the outcome or a blocker are public fields.
    const keep = (key: string): boolean =>
      !pageOnly.has(key) ||
      (key === "share" && parent === "checkpoints") ||
      (key === "reason" && (parent === "outcome" || parent === "blocker"));
    return Predicate.isObject(view)
      ? Rec.fromEntries(
          Arr.flatMap(Rec.toEntries(view), ([key, value]) =>
            keep(key) ? [[key, strip(value, key)] as const] : [],
          ),
        )
      : {};
  };

  it.live("serves the same localized report as the public API for the selected scan", () =>
    run(() =>
      Effect.gen(function* () {
        const domain = "site.example.com";
        const id = yield* completedWorkflowScan(domain, completeResult(["1.2"]));
        const latest = `/internal/web/scan-page?domain=${domain}`;
        const publicReport = (locale: string) =>
          Effect.flatMap(get(`/api/v2/scans/${domain}/report?locale=${locale}`), json);
        const first = yield* publicReport("nl");
        expect(field(first, "contract_version")).toBe("4.0");
        for (const locale of ["en", "nl"]) {
          const expected = yield* publicReport(locale);
          const page = yield* json(yield* get(`${latest}&locale=${locale}`));
          const view = field(page, "result");
          expect(view).toMatchObject({
            contract_version: "4.0",
            id,
            outcome: { status: "scored" },
          });
          expect(expected).toMatchObject(publicPart(view));
        }
        const newer = yield* seedScan(domain, "completed", olderScan(), "fresh");
        expect(newer).not.toBe(id);
        expect(yield* json(yield* get(latest))).toMatchObject({ scan: { id: newer } });
        const pinned = yield* json(yield* get(`${latest}&locale=nl&scan_id=${id}`));
        const snapshot = field(pinned, "result");
        expect(snapshot).toMatchObject({ id, contract_version: "4.0" });
        expect(first).toMatchObject(publicPart(snapshot));
      }),
    ),
  );

  it.effect("gives the missing state for a domain without a scan and for a bad snapshot id", () =>
    run(() =>
      Effect.gen(function* () {
        const none = yield* json(yield* get("/internal/web/scan-page?domain=nothing.example"));
        expect(none).toEqual({ kind: "missing", domain: "nothing.example" });
        const bad = yield* json(
          yield* get("/internal/web/scan-page?domain=nothing.example&scan_id=not-a-uuid"),
        );
        expect(bad).toEqual({ kind: "missing", domain: null });
      }),
    ),
  );

  it.effect("gives only the ranked scan of a website its place in the rankings", () =>
    run(() =>
      Effect.gen(function* () {
        const domain = "ranked.example";
        const rankedId = yield* completedWorkflowScan(domain, completeResult());
        const otherId = yield* seedScan(domain, "completed", olderScan(), "fresh");
        const path = `/internal/web/scan-page?domain=${domain}`;
        const ranked = yield* json(yield* get(`${path}&scan_id=${rankedId}`));
        expect(ranked).toMatchObject({ scan: { id: rankedId }, position: { rank: 1, total: 1 } });
        const snapshot = yield* json(yield* get(`${path}&scan_id=${otherId}`));
        expect(snapshot).toMatchObject({ scan: { id: otherId } });
        expect(snapshot).not.toHaveProperty("position");
      }),
    ),
  );

  it.effect("does not count a check as resolved when its rule changed between the scans", () =>
    run(() =>
      Effect.gen(function* () {
        const domain = "corrected.example";
        const earlier = yield* completedWorkflowScan(domain, completeResult(["2.7", "3.2"]));
        yield* TestClock.adjust("2 days");
        yield* completedWorkflowScan(domain, { ...completeResult(), rule_revision: 2 });
        const page = yield* json(
          yield* get(`/internal/web/scan-page?domain=${domain}&compare_to=${earlier}`),
        );
        expect(field(page, "comparison")).toMatchObject({
          comparable: true,
          resolved: [{ id: "ia.heading-hierarchy" }],
          new_issues: [],
          corrected: [{ id: "ia.faq-schema" }],
        });
      }),
    ),
  );

  it.effect("gives a pending scan its queue position and no result", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("first.example", "pending");
        yield* seedScan("queued.example", "pending");
        const page = yield* json(yield* get("/internal/web/scan-page?domain=queued.example"));
        expect(page).toMatchObject({ kind: "scan", queue_position: 2, result: null });
        expect(field(field(page, "scan"), "status")).toBe("pending");
      }),
    ),
  );

  it.effect("gives a failed scan its stored text and its kind", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("gone.example", "failed");
        const page = yield* json(yield* get("/internal/web/scan-page?domain=gone.example"));
        expect(field(page, "scan")).toMatchObject({
          status: "failed",
          error_message: "Domain not found. Check if the URL is correct.",
          failure_kind: "not_found",
        });
      }),
    ),
  );

  it.effect("builds the result of a completed scan in the locale of the request", () =>
    run(() =>
      Effect.gen(function* () {
        const id = yield* seedScan("done.example", "completed");
        const page = yield* json(
          yield* get("/internal/web/scan-page?domain=WWW.Done.Example&locale=nl"),
        );
        expect(page).toMatchObject({ kind: "scan", domain: "done.example", snapshot: false });
        expect(field(field(page, "scan"), "id")).toBe(id);
        const result = field(page, "result");
        expect(field(result, "methodology_label")).toBe("2026-10-30");
        const snapshot = yield* json(
          yield* get(`/internal/web/scan-page?domain=done.example&scan_id=${id}`),
        );
        expect(snapshot).toMatchObject({ kind: "scan", snapshot: true, badge_available: false });
      }),
    ),
  );

  it.effect("reads a scan under an older methodology under its own version", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("older.example", "completed", olderScan());
        const page = yield* json(yield* get("/internal/web/scan-page?domain=older.example"));
        expect(field(field(page, "result"), "methodology_label")).toBe("2026-08-24");
      }),
    ),
  );

  it.effect("refuses a snapshot of another domain", () =>
    run(() =>
      Effect.gen(function* () {
        const id = yield* seedScan("owner.example", "completed");
        yield* seedScan("other.example", "completed");
        const page = yield* json(
          yield* get(`/internal/web/scan-page?domain=other.example&scan_id=${id}`),
        );
        expect(page).toEqual({ kind: "missing", domain: "other.example" });
      }),
    ),
  );

  it.effect("keeps hostile site text as bounded data", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("hostile.example", "completed", hostileScan());
        const response = yield* get("/internal/web/scan-page?domain=hostile.example");
        expect(response.status).toBe(200);
        const body = yield* Effect.promise(() => response.text());
        expect(body).not.toContain("‮");
        expect(body.length).toBeLessThan(2_000_000);
      }),
    ),
  );

  it.effect("answers 429 after the hourly read limit", () =>
    run(() =>
      Effect.gen(function* () {
        // Spend the bucket of one address through the quota service, then ask once over HTTP.
        const quota = yield* RequestQuota;
        for (let index = 0; index < scanPageLimits.read; index += 1) {
          yield* quota.hit("web_read:203.0.113.9", scanPageLimits.read);
        }
        const limited = yield* get(
          "/internal/web/scans/00000000-0000-4000-8000-000000000000/state",
          "203.0.113.9",
        );
        expect(limited.status).toBe(429);
        expect(limited.headers.get("retry-after")).not.toBeNull();
        // Another address keeps its own bucket.
        const other = yield* get("/internal/web/scans/00000000-0000-4000-8000-000000000000/state");
        expect(other.status).toBe(404);
      }),
    ),
  );
});

describe("the reads of one page view", () => {
  /**
   * The storage services, and the number of reads that wait for one another. A read counts one
   * more than the deepest read that ended before it started. The count uses no clock.
   */
  const countedReads = Effect.gen(function* () {
    const scanning = yield* Scanning;
    const store = yield* ScanDocumentStore;
    const rankings = yield* Rankings;
    const benchmarks = yield* Benchmarks;
    const deepest = yield* Ref.make(0);
    const counted = <A, E, R>(read: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.gen(function* () {
        const depth = (yield* Ref.get(deepest)) + 1;
        // Reads that start together all start before one of them ends.
        yield* nextTurn;
        const result = yield* read;
        yield* Ref.update(deepest, (value) => Math.max(value, depth));
        return result;
      });
    const layer = Layer.mergeAll(
      Layer.succeed(Scanning, {
        ...scanning,
        latestScanByDomain: (domain) => counted(scanning.latestScanByDomain(domain)),
        scanForDomain: (domain, id, options) =>
          counted(scanning.scanForDomain(domain, id, options)),
        publicScanHistory: (domain, limit) => counted(scanning.publicScanHistory(domain, limit)),
        getWebsiteByDomain: (domain) => counted(scanning.getWebsiteByDomain(domain)),
        queuePosition: (id) => counted(scanning.queuePosition(id)),
      }),
      Layer.succeed(ScanDocumentStore, {
        ...store,
        get: (id, sha256) => counted(store.get(id, sha256)),
      }),
      Layer.succeed(Rankings, { ...rankings, rankOf: (id) => counted(rankings.rankOf(id)) }),
      Layer.succeed(Benchmarks, {
        ...benchmarks,
        latestPublishedReport: counted(benchmarks.latestPublishedReport),
      }),
    );
    return { layer, deepest };
  });

  /** The number of round trips that the page waits for, one after the other. */
  const sequentialReads = (domain: string, compareTo: string | null = null) =>
    Effect.gen(function* () {
      const { layer, deepest } = yield* countedReads;
      yield* loadScanPage({
        domain,
        scanId: null,
        compareTo,
        locale: "en",
        site: "isagentready",
      }).pipe(Effect.provide(layer));
      return yield* Ref.get(deepest);
    });

  it.effect("waits for two round trips: the scan row, then every other read", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("reads.example", "completed");
        yield* seedScan("queue.example", "pending");
        expect(yield* sequentialReads("reads.example")).toBe(2);
        expect(yield* sequentialReads("queue.example")).toBe(2);
      }),
    ),
  );

  it.effect("waits for one more round trip for the document of a compared scan", () =>
    run(() =>
      Effect.gen(function* () {
        const earlier = yield* seedScan("compare.example", "completed", olderScan());
        // The page shows the newest scan, so the two scans need different times.
        yield* TestClock.adjust("1 minute");
        yield* seedScan("compare.example", "completed", currentScan(), "fresh");
        expect(yield* sequentialReads("compare.example", earlier)).toBe(3);
      }),
    ),
  );
});

describe("a benchmark read that gives no answer", () => {
  const failed = Effect.fail(
    new DatabaseError({ operation: "latestPublishedReport", message: "failed" }),
  );
  const pageOf = (
    stored: unknown,
    latestPublishedReport: Benchmarks["Service"]["latestPublishedReport"],
  ) =>
    Effect.gen(function* () {
      const store = yield* ScanDocumentStore;
      const benchmarks = yield* Benchmarks;
      return yield* loadScanPage({
        domain: "benchmark.example",
        scanId: null,
        compareTo: null,
        locale: "en",
        site: "isagentready",
      }).pipe(
        Effect.provideService(Benchmarks, {
          ...benchmarks,
          latestPublishedReport,
        }),
        Effect.provideService(ScanDocumentStore, {
          ...store,
          get: (id, sha256) =>
            stored === undefined ? store.get(id, sha256) : Effect.succeed(stored),
        }),
        Effect.result,
      );
    });

  it.effect("stops the page of a readable document only", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("benchmark.example", "completed");
        for (const read of [failed, Effect.never]) {
          const unreadable = yield* pageOf({}, read);
          expect(Result.isSuccess(unreadable) && field(unreadable.success, "result")).toBeNull();
        }
        expect(Result.isFailure(yield* pageOf(undefined, failed))).toBe(true);
      }),
    ),
  );
});

describe("GET /internal/web/scans/:id/state", () => {
  it.effect("gives the status, the queue position and the failure text", () =>
    run(() =>
      Effect.gen(function* () {
        const id = yield* seedScan("state.example", "failed");
        const state = yield* json(yield* get(`/internal/web/scans/${id}/state`));
        expect(state).toEqual({
          id,
          status: "failed",
          queue_position: 0,
          error_message: "Domain not found. Check if the URL is correct.",
        });
        expect((yield* get("/internal/web/scans/nope/state")).status).toBe(404);
      }),
    ),
  );
});

describe("GET /internal/web/scan-target", () => {
  it.effect("gives the Phoenix messages of the URL check", () =>
    run(() =>
      Effect.gen(function* () {
        expect(yield* json(yield* get("/internal/web/scan-target?url="))).toEqual({
          ok: false,
          message: "Please enter a URL",
        });
        expect(yield* json(yield* get("/internal/web/scan-target?url=localhost"))).toEqual({
          ok: false,
          message: "Cannot scan local or private addresses",
        });
        expect(yield* json(yield* get("/internal/web/scan-target?url=example.com"))).toMatchObject({
          ok: true,
          domain: "example.com",
        });
      }),
    ),
  );
});

describe("GET /internal/web/scan-export", () => {
  it.effect("gives the Markdown and the prompt of a completed scan, and 404 otherwise", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("export.example", "completed");
        const markdown = yield* json(
          yield* get("/internal/web/scan-export?domain=export.example&format=markdown"),
        );
        expect(String(field(markdown, "text"))).toContain("export.example");
        expect(field(markdown, "path")).toBe("/en/scan/export.example");
        const prompt = yield* json(
          yield* get("/internal/web/scan-export?domain=export.example&format=prompt"),
        );
        expect(String(field(prompt, "text"))).toContain("BEGIN_UNTRUSTED_SITE_DATA");
        yield* seedScan("running.example", "running");
        expect(
          (yield* get("/internal/web/scan-export?domain=running.example&format=markdown")).status,
        ).toBe(404);
      }),
    ),
  );

  it.effect(
    "renders 2027-01 exports from contract 4.0 and keeps contract 3.2 for older scans",
    () =>
      run(() =>
        Effect.gen(function* () {
          const v4Scan: StoredScan = {
            ...scan2027({
              "ia.semantic-structure": { status: "fail", reason: "semantic_structure_missing" },
              "ia.site-identity-schema": { status: "fail", reason: "site_identity_missing" },
              "ia.agent-auth-metadata": { status: "fail", reason: "agent_auth_missing" },
            }),
            surface_classification: { surfaces: ["website", "api", "auth"] },
          };
          yield* seedScan("v4.example", "completed", v4Scan);
          const v4Markdown = String(
            field(
              yield* json(
                yield* get("/internal/web/scan-export?domain=v4.example&format=markdown"),
              ),
              "text",
            ),
          );
          expect(v4Markdown).toContain("## Summary");
          expect(v4Markdown).toContain("## Headline categories");
          expect(v4Markdown).toContain("### Access and discovery");
          expect(v4Markdown).toContain("### Readable content");
          expect(v4Markdown).toContain("### Interaction");
          expect(v4Markdown).toContain("### Agent interfaces");
          expect(v4Markdown).toContain("## Panels");
          expect(v4Markdown).not.toMatch(/stable-core/iu);
          for (const id of [
            "ia.semantic-structure",
            "ia.site-identity-schema",
            "ia.agent-auth-metadata",
          ]) {
            const [, section = ""] = Str.split(`- ${id} `)(v4Markdown);
            const [entry] = Str.split("\n- ia.")(section);
            expect(entry).toContain("- Fix:");
            expect(entry).toContain("- Verify");
          }

          const v4Prompt = String(
            field(
              yield* json(yield* get("/internal/web/scan-export?domain=v4.example&format=prompt")),
              "text",
            ),
          );
          for (const id of [
            "ia.semantic-structure",
            "ia.site-identity-schema",
            "ia.agent-auth-metadata",
          ]) {
            expect(v4Prompt).toContain(`Checkpoint ${id}`);
            const [, section = ""] = Str.split(`Checkpoint ${id}\n`)(v4Prompt);
            const [block] = Str.split("\nCheckpoint ")(section);
            expect(block).toContain("Fix steps:");
            expect(block).toContain("Verification");
            expect(block).toContain(`--checkpoint ${id}`);
          }

          yield* seedScan("legacy.example", "completed", olderScan());
          const olderMarkdown = String(
            field(
              yield* json(
                yield* get("/internal/web/scan-export?domain=legacy.example&format=markdown"),
              ),
              "text",
            ),
          );
          expect(olderMarkdown).toContain("## General stable-core summary");
          expect(olderMarkdown).toContain("## Category results");
        }),
      ),
  );
});

describe("the exports of a scan whose access gate failed", () => {
  it.live("give the prompt the one remedy and the Markdown no evidence behind the gate", () =>
    run(() =>
      Effect.gen(function* () {
        const domain = "blocked.example.com";
        yield* completedWorkflowScan(domain, completeResult(["1.8", "2.3", "3.1"]));
        const exportOf = (format: string, locale: string) =>
          Effect.map(
            Effect.flatMap(
              get(`/internal/web/scan-export?domain=${domain}&format=${format}&locale=${locale}`),
              json,
            ),
            (body) => String(field(body, "text")),
          );
        const prompt = yield* exportOf("prompt", "nl");
        expect(prompt).toContain("Checkpoint ia.bot-accessibility");
        expect(prompt).toContain("Laat de homepage botverzoeken met HTTP 200 beantwoorden.");
        expect(prompt).not.toContain("No actionable issues were selected.");
        expect(prompt).not.toMatch(
          /Checkpoint (2\.3|3\.1|ia\.high-value-schema|ia\.server-rendered-content)/u,
        );
        const markdown = yield* exportOf("markdown", "en");
        expect(markdown).toContain("## Access gate");
        expect(markdown).toContain("- Checkpoint: ia.bot-accessibility");
        expect(markdown).not.toContain("## Prioritized issues");
        expect(markdown).not.toMatch(
          /Potential gain|### (2\.3|3\.1|ia\.high-value-schema|ia\.server-rendered-content):/u,
        );
      }),
    ),
  );
});

describe("the exports of a hostile scan", () => {
  /** The control and bidi characters of the hostile scan. */
  const hiddenCharacters = Arr.map([0x00, 0x07, 0x1b, 0x202e], (point) =>
    String.fromCodePoint(point),
  );

  const exportOf = (format: "markdown" | "prompt") =>
    Effect.gen(function* () {
      const response = yield* get(
        `/internal/web/scan-export?domain=hostile.example&format=${format}`,
      );
      expect(response.status).toBe(200);
      return String(field(yield* json(response), "text"));
    });

  it.effect(
    "escapes markup, refuses script links, shows hidden characters and bounds long values in the Markdown",
    () =>
      run(() =>
        Effect.gen(function* () {
          yield* seedScan("hostile.example", "completed", hostileScan());
          const markdown = yield* exportOf("markdown");
          // Each `<` of the site text has its Markdown escape. The catalog code blocks hold markup.
          expect(markdown).not.toMatch(/(?<!\\)<img src=x/);
          expect(markdown).not.toMatch(/(?<!\\)<script>alert/);
          expect(markdown).toContain("\\<script\\>");
          expect(markdown).not.toContain("](javascript:");
          expect(markdown).not.toContain("](data:");
          for (const hidden of hiddenCharacters) {
            expect(markdown).not.toContain(hidden);
          }
          expect(markdown).toContain("\\u202E");
          expect(markdown).toContain("%{domain} and %{count}");
          expect(markdown).not.toContain(hostileText.long);
          const lines = Str.split(markdown, "\n");
          expect(Arr.every(lines, (line) => line.length < 10_000)).toBe(true);
        }),
      ),
  );

  it.effect("keeps site text inside the data blocks of the prompt, escaped and bounded", () =>
    run(() =>
      Effect.gen(function* () {
        yield* seedScan("hostile.example", "completed", hostileScan());
        const prompt = yield* exportOf("prompt");
        // Outside the data blocks the prompt holds no site text.
        const outside = Str.replace(
          /BEGIN_UNTRUSTED_SITE_DATA_(\w+)\n[\s\S]*?\nEND_UNTRUSTED_SITE_DATA_\1/g,
          "",
        )(prompt);
        expect(outside).not.toContain("alert(");
        expect(outside).not.toContain("javascript:");
        expect(outside).not.toContain("%{domain}");
        expect(prompt).toContain("%{domain} and %{count}");
        for (const hidden of hiddenCharacters) {
          expect(prompt).not.toContain(hidden);
        }
        expect(prompt).not.toContain(hostileText.long);
      }),
    ),
  );
});

describe("POST /internal/web/report-requests", () => {
  const form = (scanId: string, email: string) => ({
    scan_id: scanId,
    domain: "report.example",
    email,
    company_name: "",
    locale: "nl",
  });

  it.effect("checks the form, stores the request and sends the e-mail", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const id = yield* seedScan("report.example", "completed");
        const invalid = yield* json(yield* post("/internal/web/report-requests", form(id, "nope")));
        expect(invalid).toEqual({
          status: "invalid",
          errors: [{ field: "email", code: "format" }],
        });
        const blank = yield* json(yield* post("/internal/web/report-requests", form(id, " ")));
        expect(blank).toEqual({ status: "invalid", errors: [{ field: "email", code: "blank" }] });
        const sent = yield* json(
          yield* post("/internal/web/report-requests", form(id, "Owner@Example.com")),
        );
        expect(sent).toEqual({ status: "verification_sent" });
        const repeated = yield* json(
          yield* post("/internal/web/report-requests", {
            ...form(id, "Owner@Example.com"),
            locale: "en",
          }),
        );
        expect(repeated).toEqual({ status: "verification_sent" });
        const mails = yield* Ref.get(recorder.mails);
        const verification = {
          kind: "verification",
          requestId: expect.any(String),
          leadId: expect.any(String),
          locale: "nl",
        };
        expect(mails).toEqual([verification, verification]);
        expect(mails[1]).toEqual(mails[0]);
      }),
    ),
  );

  it.effect("refuses invalid lead links on both private POST endpoints", () =>
    run(() =>
      Effect.gen(function* () {
        for (const action of ["verify", "unsubscribe"]) {
          const response = yield* post(`/internal/web/leads/${action}`, { token: "invalid" });
          expect(response.status).toBe(400);
          expect(yield* json(response)).toEqual({ status: "invalid" });
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
      }),
    ),
  );

  it.effect("refuses a scan of another domain and a scan that is not completed", () =>
    run(() =>
      Effect.gen(function* () {
        const running = yield* seedScan("report.example", "running");
        expect(
          yield* json(yield* post("/internal/web/report-requests", form(running, "a@b.co"))),
        ).toEqual({ status: "not_found" });
        const other = yield* seedScan("elsewhere.example", "completed");
        expect(
          yield* json(yield* post("/internal/web/report-requests", form(other, "a@b.co"))),
        ).toEqual({ status: "not_found" });
      }),
    ),
  );

  it.effect("reports a failed e-mail without a claim that it was sent", () =>
    run(
      () =>
        Effect.gen(function* () {
          const id = yield* seedScan("report.example", "completed");
          expect(
            yield* json(yield* post("/internal/web/report-requests", form(id, "a@b.co"))),
          ).toEqual({ status: "delivery_failed" });
        }),
      { failMail: new ReportDeliveryFailed({ reason: "queue_unavailable" }) },
    ),
  );

  /** Sends 6 requests of one mailbox while the outbox fails. The limit is 5. */
  const answersOfFailures = (failMail: ReportDeliveryFailed) =>
    run(
      () =>
        Effect.gen(function* () {
          const id = yield* seedScan("report.example", "completed");
          const answers: Array<unknown> = [];
          for (let index = 0; index < 6; index += 1) {
            const answer = yield* post("/internal/web/report-requests", form(id, "a@b.co"));
            answers.push(field(yield* json(answer), "status"));
          }
          return answers;
        }),
      { failMail },
    );

  it.effect("gives the mailbox unit back when the outbox refuses the message", () =>
    Effect.gen(function* () {
      const failure = new ReportDeliveryFailed({ reason: "queue_unavailable", neverSent: true });
      expect(yield* answersOfFailures(failure)).toEqual(Arr.makeBy(6, () => "delivery_failed"));
    }),
  );

  it.effect("keeps the mailbox unit spent when the message can still go out", () =>
    Effect.gen(function* () {
      const failure = new ReportDeliveryFailed({ reason: "queue_unavailable" });
      expect(yield* answersOfFailures(failure)).toEqual([
        ...Arr.makeBy(5, () => "delivery_failed"),
        "verification_sent",
      ]);
    }),
  );

  it.effect("gives the mailbox unit back when the database does not store the request", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* seedScan("report.example", "completed");
        const scanning = yield* Scanning;
        const failure = new DatabaseError({ operation: "requestReport", message: "failed" });
        const request = requestReport({
          ip: "192.0.2.1",
          scanId,
          domain: "report.example",
          email: "a@b.co",
          companyName: "",
          locale: "en",
          source: "isagentready",
        });
        for (let index = 0; index < 5; index += 1) {
          const failed = yield* request.pipe(
            Effect.provideService(Scanning, {
              ...scanning,
              requestReport: () => Effect.fail(failure),
            }),
            Effect.flip,
          );
          expect(failed).toBe(failure);
        }
        yield* request;
        expect(yield* Ref.get(recorder.mails)).toHaveLength(1);
      }),
    ),
  );

  /** One request of the mailbox with a changed counter and mailer. */
  const requestWith = (
    scanId: string,
    quota: ScanQuota["Service"],
    mailer: ReportMailer["Service"],
  ) =>
    requestReport({
      ip: "192.0.2.1",
      scanId,
      domain: "report.example",
      email: "a@b.co",
      companyName: "",
      locale: "en",
      source: "isagentready",
    }).pipe(Effect.provideService(ScanQuota, quota), Effect.provideService(ReportMailer, mailer));

  const failOnce = (count: Ref.Ref<number>, failure: Effect.Effect<never>) =>
    Effect.flatMap(
      Ref.getAndUpdate(count, (value) => value + 1),
      (value) => (value === 0 ? failure : Effect.void),
    );

  /**
   * Sends 8 requests of one mailbox and counts the e-mails. The first call of
   * the counter method fails before or after its write.
   */
  const mailsAfterFailure = (
    method: "consume" | "refund",
    moment: "before" | "after",
    refuseFirst: boolean,
  ) =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* seedScan("report.example", "completed");
        const quota = yield* ScanQuota;
        const mailer = yield* ReportMailer;
        const calls = yield* Ref.make(0);
        const lost = failOnce(calls, Effect.die("connection lost"));
        const breaks = <A>(name: typeof method, call: Effect.Effect<A>) => {
          if (name !== method) return call;
          return moment === "before" ? Effect.andThen(lost, call) : Effect.tap(call, () => lost);
        };
        const broken = ScanQuota.of({
          consume: (bucket, request) => breaks("consume", quota.consume(bucket, request)),
          refund: quota.refund,
          refundOnce: (key, requestId) => breaks("refund", quota.refundOnce(key, requestId)),
        });
        const sends = yield* Ref.make(refuseFirst ? 0 : 1);
        const refusal = new ReportDeliveryFailed({ reason: "queue_unavailable", neverSent: true });
        const refusing = ReportMailer.of({
          send: (mail, attemptId) =>
            Effect.flatMap(
              Ref.getAndUpdate(sends, (value) => value + 1),
              (value) => (value === 0 ? Effect.fail(refusal) : mailer.send(mail, attemptId)),
            ),
        });
        for (let index = 0; index < 8; index += 1) {
          yield* requestWith(scanId, broken, refusing);
        }
        return (yield* Ref.get(recorder.mails)).length;
      }),
    );

  it.effect("sends exactly 5 e-mails when one call of the counter fails", () =>
    Effect.gen(function* () {
      expect(yield* mailsAfterFailure("consume", "after", false)).toBe(5);
      expect(yield* mailsAfterFailure("refund", "before", true)).toBe(5);
      expect(yield* mailsAfterFailure("refund", "after", true)).toBe(5);
    }),
  );

  /** A mailer that refuses the fifth e-mail. */
  const refuseFifth = (mailer: ReportMailer["Service"]) =>
    Effect.map(Ref.make(0), (sends) =>
      ReportMailer.of({
        send: (mail, attemptId) =>
          Effect.flatMap(
            Ref.updateAndGet(sends, (value) => value + 1),
            (value) =>
              value === 5
                ? Effect.fail(
                    new ReportDeliveryFailed({ reason: "queue_unavailable", neverSent: true }),
                  )
                : mailer.send(mail, attemptId),
          ),
      }),
    );

  it.effect("keeps the mailbox limit when a counter of an earlier version stops halfway", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* seedScan("report.example", "completed");
        const quota = yield* ScanQuota;
        const refusing = yield* refuseFifth(yield* ReportMailer);
        // The earlier refund lowered the count first and kept the reservation after a failure.
        const earlier = ScanQuota.of({
          consume: quota.consume,
          refund: (key) =>
            Effect.suspend(() => {
              const entries = recorder.counters.get(key) ?? new Map<string, unknown>();
              for (const [name, count] of entries) {
                if (Str.startsWith("window:")(name)) entries.set(name, Number(count) - 1);
              }
              return Effect.die("storage failed");
            }),
          refundOnce: () => Effect.die("no such method"),
        });
        for (let index = 0; index < 9; index += 1) {
          yield* requestWith(scanId, earlier, refusing);
        }
        expect((yield* Ref.get(recorder.mails)).length).toBeLessThanOrEqual(5);
      }),
    ),
  );

  it.effect("completes the refund of a refused e-mail when the client goes away", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* seedScan("report.example", "completed");
        const quota = yield* ScanQuota;
        const refusing = yield* refuseFifth(yield* ReportMailer);
        const started = yield* Deferred.make<void>();
        const open = yield* Deferred.make<void>();
        const slow = <A>(call: Effect.Effect<A>) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(open)),
            Effect.andThen(call),
          );
        const waiting = ScanQuota.of({
          consume: quota.consume,
          refund: (key, requestId) => slow(quota.refund(key, requestId)),
          refundOnce: (key, requestId) => slow(quota.refundOnce(key, requestId)),
        });
        for (let index = 0; index < 4; index += 1) {
          yield* requestWith(scanId, waiting, refusing);
        }
        const refused = yield* Effect.forkChild(requestWith(scanId, waiting, refusing));
        yield* Deferred.await(started);
        const stop = yield* Effect.forkChild(Fiber.interrupt(refused));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(open, undefined);
        yield* Fiber.join(stop);
        yield* requestWith(scanId, quota, refusing);
        yield* requestWith(scanId, quota, refusing);
        expect(yield* Ref.get(recorder.mails)).toHaveLength(5);
      }),
    ),
  );

  it.effect("gives the mailbox unit back when the request stops before the e-mail", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const scanId = yield* seedScan("report.example", "completed");
        const quota = yield* ScanQuota;
        const mailer = yield* ReportMailer;
        const taken = yield* Deferred.make<void>();
        const waiting = ScanQuota.of({
          ...quota,
          consume: (bucket, request) =>
            Effect.andThen(
              Effect.andThen(quota.consume(bucket, request), Deferred.succeed(taken, undefined)),
              Effect.never,
            ),
        });
        const stopped = yield* Effect.forkChild(requestWith(scanId, waiting, mailer));
        yield* Deferred.await(taken);
        yield* Fiber.interrupt(stopped);
        for (let index = 0; index < 6; index += 1) {
          yield* requestWith(scanId, quota, mailer);
        }
        expect(yield* Ref.get(recorder.mails)).toHaveLength(5);
      }),
    ),
  );

  it.effect("limits each address to 20 requests an hour, before the form check", () =>
    run(() =>
      Effect.gen(function* () {
        for (let index = 0; index < 20; index += 1) {
          yield* post("/internal/web/report-requests", form("x", "bad"), "192.0.2.44");
        }
        const limited = yield* json(
          yield* post("/internal/web/report-requests", form("x", "bad"), "192.0.2.44"),
        );
        expect(field(limited, "status")).toBe("rate_limited");
      }),
    ),
  );

  const gmail = (local: string): string => `${local}@gmail.com`;
  const googlemail = (local: string): string => `${local}@googlemail.com`;

  it.effect("sends one mailbox at most 5 report e-mails an hour, from any client", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const answers: Array<unknown> = [];
        for (let index = 0; index < 7; index += 1) {
          const domain = `recipient${index}.example`;
          const id = yield* seedScan(domain, "completed");
          const answer = yield* post(
            "/internal/web/report-requests",
            // Tags and Gmail dots name the same mailbox.
            {
              ...form(
                id,
                [gmail("sample"), gmail(`sample+${index}`), googlemail("Sam.Ple")][index % 3] ?? "",
              ),
              domain,
            },
            `192.0.2.${index + 1}`,
          );
          answers.push(yield* json(answer));
        }
        // The answer stays the same, so it does not tell that the address got e-mails.
        expect(answers).toEqual(Arr.makeBy(7, () => ({ status: "verification_sent" })));
        expect(yield* Ref.get(recorder.mails)).toHaveLength(5);
      }),
    ),
  );
});

describe("GET /internal/web/sitemap-domains", () => {
  it.effect("returns seeded domains whose newest scan is completed and ranked, in rank order", () =>
    run(() =>
      Effect.gen(function* () {
        yield* rankedWebsite("second.example", 50, Date.UTC(2026, 10, 29, 8, 0, 0), { rankNl: 2 });
        yield* rankedWebsite("first.example", 60, Date.UTC(2026, 10, 30, 10, 0, 0), { rankNl: 1 });
        yield* seedScan("unranked.example", "completed");
        const { website: busy } = yield* rankedWebsite(
          "busy.example",
          60,
          Date.UTC(2026, 10, 28, 12, 0, 0),
          { rankNl: 3 },
        );
        yield* TestClock.setTime(Date.UTC(2026, 10, 30, 12, 0, 0));
        yield* pendingScan(busy.id);
        const response = yield* get("/internal/web/sitemap-domains");
        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual([
          { domain: "first.example", completedAt: "2026-11-30T10:00:00.000Z" },
          { domain: "second.example", completedAt: "2026-11-29T08:00:00.000Z" },
        ]);
      }),
    ),
  );

  it.effect("limits requests with the web_read bucket", () =>
    run(() =>
      Effect.gen(function* () {
        const quota = yield* RequestQuota;
        const ip = "192.0.2.99";
        for (let index = 0; index < scanPageLimits.read; index += 1) {
          yield* quota.hit(`web_read:${ip}`, scanPageLimits.read);
        }
        const limited = yield* get("/internal/web/sitemap-domains", ip);
        expect(limited.status).toBe(429);
      }),
    ),
  );
});
