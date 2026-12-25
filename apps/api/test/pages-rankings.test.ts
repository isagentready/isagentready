/**
 * `GET /pages/{locale}/rankings[/{industry}]`: the view model of the rankings
 * pages for the web app.
 */
import { describe, expect, it } from "@effect/vitest";
import { Rankings } from "@isagentready/db/Rankings";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { rankedWebsite } from "../../../packages/db/test/support/fixtures.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.internal";
const NOW = 1_800_000_000_000;

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

const get = (path: string) => serve(new Request(`${BASE}${path}`));

const view = (path: string) =>
  Effect.gen(function* () {
    const response = yield* get(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = yield* Effect.promise(() => response.json());
    return body;
  });

describe("the rankings view model", () => {
  it.effect("gives the rows, the statistics, the options and the top list", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("high.example", 82, NOW - 2_000, { category: "Finance" });
        yield* rankedWebsite("low.example", 30, NOW - 1_000);
        const body = yield* view("/pages/en/rankings");
        expect(body).toMatchObject({
          industry: null,
          params: { page: 1, sort: "score_desc", category: null, grade: null, search: "" },
          stats: { total: 2, average: 56, green: 1, greenMinimum: 75 },
          total: 2,
          pages: 1,
          rows: [
            { rank: 1, domain: "high.example", score: 82, grade: "A" },
            { rank: 2, domain: "low.example", score: 30, grade: "D" },
          ],
          topList: { total: 2, domains: ["high.example", "low.example"] },
          grades: [
            { id: "high", label: "A-B", min: 75, max: 100, tone: "green" },
            { id: "mid", label: "C", min: 60, max: 74, tone: "orange" },
            { id: "low", label: "D-F", min: 0, max: 59, tone: "red" },
          ],
          unranked: { "not-measurable": 0, incomplete: 0, historical: 0 },
        });
        expect(body).toHaveProperty(
          "industries",
          expect.arrayContaining([{ slug: "finance", label: "Finance", websites: 1 }]),
        );
        expect(body).toHaveProperty("rows.0.industry", "Finance");
        expect(body).toHaveProperty("rows.1.industry", null);
        expect(body).toHaveProperty("stats.gradeMix", [
          { grade: "F", websites: 1 },
          { grade: "D", websites: 0 },
          { grade: "C", websites: 0 },
          { grade: "B", websites: 1 },
          { grade: "A", websites: 0 },
        ]);
      }),
    ),
  );

  it.effect("scopes an industry and gives the English msgids as labels", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("bank.example", 82, NOW - 2_000, { category: "Finance" });
        yield* rankedWebsite("other.example", 60, NOW - 1_000);
        const body = yield* view("/pages/nl/rankings/finance?grade=high");
        expect(body).toMatchObject({
          industry: { slug: "finance", label: "Finance" },
          params: { grade: "high" },
          stats: { total: 1 },
          total: 1,
          rows: [{ domain: "bank.example" }],
          topList: null,
        });
      }),
    ),
  );

  it.effect("ignores unknown values and bounds the search", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("ranked.example", 50, NOW - 1_000);
        const body = yield* view(
          `/pages/en/rankings?page=abc&sort=drop&category=evil&grade=%3Cb%3E&search=${Str.repeat(500)("A")}`,
        );
        expect(body).toMatchObject({
          params: { page: 1, sort: "score_desc", category: null, grade: null },
          rows: [],
        });
        expect(body).toHaveProperty("params.search", Str.repeat(100)("a"));
      }),
    ),
  );

  it.effect("labels a stored domain with invisible characters replaced, and keeps the domain", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("evil\u202Emoc.example", 82, NOW - 2_000);
        const body = yield* view("/pages/en/rankings");
        // The label shows the replacement; the link and the structured data keep the domain.
        expect(body).toMatchObject({
          rows: [{ domain: "evil\u202Emoc.example", label: "evil\uFFFDmoc.example" }],
          topList: { domains: ["evil\u202Emoc.example"] },
        });
      }),
    ),
  );

  it.effect("answers 404 for an unknown locale or industry", () =>
    run(
      Effect.gen(function* () {
        expect((yield* get("/pages/de/rankings")).status).toBe(404);
        expect((yield* get("/pages/en/rankings/not-an-industry")).status).toBe(404);
      }),
    ),
  );

  it.effect("uses the agent interfaces category by default on webmcpaudit.com", () =>
    run(
      Effect.gen(function* () {
        const body = yield* view("/pages/en/rankings?site=webmcpaudit");
        expect(body).toMatchObject({
          params: { category: "agent-interfaces" },
          defaultCategory: "agent-interfaces",
        });
        const all = yield* view("/pages/en/rankings?site=webmcpaudit&category=all");
        expect(all).toMatchObject({ params: { category: null } });
      }),
    ),
  );
});

describe("the home view model", () => {
  it.effect("gives the statistics and the six best websites", () =>
    run(
      Effect.gen(function* () {
        for (const [index, score] of [90, 82, 70, 60, 50, 30, 20].entries()) {
          yield* rankedWebsite(`site${index}.example`, score, NOW - 1_000 * (index + 1));
        }
        const body = yield* view("/pages/en/home");
        expect(body).toMatchObject({
          stats: { total: 7, average: 57, green: 2, greenMinimum: 75 },
          rows: [
            { rank: 1, domain: "site0.example", score: 90 },
            { rank: 2, domain: "site1.example", score: 82 },
            { rank: 3, domain: "site2.example", score: 70 },
            { rank: 4, domain: "site3.example", score: 60 },
            { rank: 5, domain: "site4.example", score: 50 },
            { rank: 6, domain: "site5.example", score: 30 },
          ],
          categories: [
            { slug: "access-discovery" },
            { slug: "readable-content" },
            { slug: "interaction" },
            { slug: "agent-interfaces" },
          ],
          grades: [{ id: "high" }, { id: "mid" }, { id: "low" }],
        });
        expect(body).toHaveProperty("rows.length", 6);
        expect(body).toMatchObject({
          activity: {
            scanned: 7,
            averageGrade: "D",
            latest: [
              { domain: "site0.example", result: { score: 90 } },
              { domain: "site1.example", result: { score: 82 } },
              { domain: "site2.example", result: { score: 70 } },
              { domain: "site3.example", result: { score: 60 } },
            ],
          },
        });
      }),
    ),
  );

  it.effect("gives empty statistics and no rows for an empty database", () =>
    run(
      Effect.gen(function* () {
        const body = yield* view("/pages/nl/home");
        expect(body).toMatchObject({ stats: { total: 0, average: 0, green: 0 }, rows: [] });
      }),
    ),
  );

  it.effect("answers 404 for an unknown locale", () =>
    run(
      Effect.gen(function* () {
        expect((yield* get("/pages/de/home")).status).toBe(404);
      }),
    ),
  );
});

describe("the compare view model", () => {
  it.effect("gives the field errors of an invalid or repeated domain", () =>
    run(
      Effect.gen(function* () {
        expect(yield* view("/pages/en/compare?a=&b=example.com")).toMatchObject({
          state: "select",
          domainA: "",
          domainB: "example.com",
          errorA: "Please enter a URL",
          errorB: null,
        });
        expect(
          yield* view("/pages/nl/compare?a=https%3A%2F%2Fwww.example.com&b=example.com"),
        ).toMatchObject({
          state: "select",
          errorA: null,
          errorB: "Vul twee verschillende domeinen in",
        });
        expect(
          yield* view(
            `/pages/en/compare?a=${encodeURIComponent(`https://example.org/${Str.repeat(2_100)("x")}`)}&b=other.example`,
          ),
        ).toMatchObject({
          state: "select",
          errorA: "URL is too long (max 2048 characters)",
          errorB: null,
        });
        expect((yield* get("/pages/de/compare?a=a.example&b=b.example")).status).toBe(404);
      }),
    ),
  );

  it.effect("keeps the field error when the form is sent again after HTML parsing", () => {
    // HTML parsing replaces NUL with U+FFFD (3 UTF-8 bytes); `<input type="text">` strips CR and LF.
    const sendForm = (value: unknown): string =>
      Str.replaceAll("\0", "\uFFFD")(Str.replaceAll(/[\r\n]/g, "")(String(value)));
    const field = (body: unknown, key: string): unknown =>
      typeof body === "object" && body !== null ? Reflect.get(body, key) : null;
    const query = (side: "a" | "b", value: string): string => {
      const other = side === "a" ? "b" : "a";
      return `/pages/en/compare?${side}=${encodeURIComponent(value)}&${other}=other.example`;
    };
    return run(
      Effect.gen(function* () {
        for (const [input, error] of [
          [
            `https://example.org/a\n\né${Str.repeat(2_100)("x")}`,
            "URL is too long (max 2048 characters)",
          ],
          [
            `https://example.org/a\r\n${Str.repeat(2_100)("x")}`,
            "URL is too long (max 2048 characters)",
          ],
          [`not a domain\0${Str.repeat(2_034)("x")}`, "Please enter a valid domain"],
          [`not a domain\0${Str.repeat(2_035)("x")}`, "Please enter a valid domain"],
          ["https://exa\nmple.com", "Please enter a valid domain"],
          ["https://a\nb@intranet", "URL must not contain credentials"],
          ["https://\n@intranet", "URL must not contain credentials"],
          ["a@\n@", "Please enter a valid domain"],
          ["https://a b@\n@", "Please enter a valid domain"],
        ] as const) {
          for (const [side, valueKey, errorKey] of [
            ["a", "domainA", "errorA"],
            ["b", "domainB", "errorB"],
          ] as const) {
            const first = yield* view(query(side, input));
            expect(field(first, errorKey)).toBe(error);
            const shownValue = String(field(first, valueKey));
            const sent = sendForm(shownValue);
            expect(sent).toBe(shownValue);
            expect(field(yield* view(query(side, sent)), errorKey)).toBe(error);
          }
        }
      }),
    );
  });

  it.effect("keeps a valid field valid when the form is sent again after HTML parsing", () => {
    // HTML parsing replaces NUL with U+FFFD (3 UTF-8 bytes); `<input type="text">` strips CR and LF.
    const sendForm = (value: unknown): string =>
      Str.replaceAll("\0", "\uFFFD")(Str.replaceAll(/[\r\n]/g, "")(String(value)));
    const field = (body: unknown, key: string): unknown =>
      typeof body === "object" && body !== null ? Reflect.get(body, key) : null;
    const validWithNul = `https://example.org/\0${Str.repeat(2_027)("x")}`;
    const query = (side: "a" | "b", value: string, otherValue: string): string => {
      const other = side === "a" ? "b" : "a";
      return `/pages/en/compare?${side}=${encodeURIComponent(value)}&${other}=${encodeURIComponent(otherValue)}`;
    };
    return run(
      Effect.gen(function* () {
        for (const [side, valueKey] of [
          ["a", "domainA"],
          ["b", "domainB"],
        ] as const) {
          for (const otherValue of ["", "example.org"]) {
            const first = yield* view(query(side, validWithNul, otherValue));
            expect(field(first, "state")).toBe("select");
            const shownValue = String(field(first, valueKey));
            expect(shownValue).not.toContain("\0");
            const sent = sendForm(shownValue);
            const second = yield* view(query(side, sent, "other.example"));
            expect(field(second, "state")).toBe("pending");
          }
        }
      }),
    );
  });

  it.effect("gives the status of each side when a scan is missing", () =>
    run(
      Effect.gen(function* () {
        yield* rankedWebsite("ranked.example", 82, NOW - 2_000);
        expect(
          yield* view("/pages/en/compare?a=ranked.example&b=https%3A%2F%2Fnew.example%2Fpath"),
        ).toEqual({
          state: "pending",
          a: { domain: "ranked.example", status: "completed" },
          b: { domain: "new.example", status: "none" },
        });
      }),
    ),
  );

  it.live("runs latest scan lookups and post-row reads concurrently", () =>
    Effect.gen(function* () {
      const recorder = yield* makeRecorder;
      const open = yield* Ref.make(true);
      return yield* Effect.gen(function* () {
        yield* completedScan("alpha.example", completeResult(["1.2"]));
        yield* completedScan("beta.example", completeResult(["1.2"]));

        const makeBarrier = (expected: number) =>
          Effect.gen(function* () {
            const active = yield* Ref.make(0);
            const maxActive = yield* Ref.make(0);
            const ready = yield* Deferred.make<void>();
            const gate = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
              Effect.gen(function* () {
                const current = yield* Ref.updateAndGet(active, (count) => count + 1);
                yield* Ref.update(maxActive, (peak) => Math.max(peak, current));
                if (current >= expected) {
                  yield* Deferred.succeed(ready, undefined);
                } else {
                  yield* Deferred.await(ready).pipe(Effect.timeoutOption("250 millis"));
                }
                return yield* effect;
              }).pipe(Effect.ensuring(Ref.update(active, (count) => count - 1)));
            return { gate, maxActive };
          });

        const latestBarrier = yield* makeBarrier(2);
        const postRowBarrier = yield* makeBarrier(4);

        const scanning = yield* Scanning;
        const documents = yield* ScanDocumentStore;
        const rankings = yield* Rankings;

        const body = yield* view("/pages/en/compare?a=alpha.example&b=beta.example").pipe(
          Effect.provideService(Scanning, {
            ...scanning,
            latestScanByDomain: (domain) => latestBarrier.gate(scanning.latestScanByDomain(domain)),
          }),
          Effect.provideService(ScanDocumentStore, {
            ...documents,
            get: (scanId, sha256) => postRowBarrier.gate(documents.get(scanId, sha256)),
          }),
          Effect.provideService(Rankings, {
            ...rankings,
            rankOf: (scanId) => postRowBarrier.gate(rankings.rankOf(scanId)),
          }),
        );

        expect(body).toMatchObject({ state: "compare" });
        expect(yield* Ref.get(latestBarrier.maxActive)).toBe(2);
        expect(yield* Ref.get(postRowBarrier.maxActive)).toBe(4);
      }).pipe(Effect.provide(services(recorder, open)));
    }),
  );
});
