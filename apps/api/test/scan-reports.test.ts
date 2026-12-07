/**
 * The scan reports of API v1 through the frame: `GET /api/v1/scan/{domain}`
 * (`serialize_scan_report/3`), a scan in cooldown on `POST /api/v1/scan`,
 * and `GET /api/v1/rankings` (`serialize_scan/2`). Cases of
 * `scan_controller_test.exs`. The replay lane compares the bodies with
 * Phoenix.
 */
import { describe, expect, it } from "@effect/vitest";
import { activeScannerCheckpointIds, methodologyVersion } from "@isagentready/scanner/methodology";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./support/results.ts";

const BASE = "https://api.example";
const DOMAIN = "site.example.com";
const FAILING = activeScannerCheckpointIds("security", methodologyVersion)[0] ?? "";

const services = (recorder: Parameters<typeof testServices>[0], open: Ref.Ref<boolean>) =>
  Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );

const run = <A, E>(body: Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    return yield* body.pipe(Effect.provide(services(recorder, open)));
  });

type Fields = Readonly<Record<string, unknown>>;

const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

const bodyOf = (response: Response) =>
  Effect.map(
    Effect.promise(() => response.json()),
    (json: unknown) => fieldsOf(json),
  );

const getJson = (path: string) =>
  Effect.gen(function* () {
    const response = yield* serve(new Request(`${BASE}${path}`));
    return { status: response.status, body: yield* bodyOf(response) };
  });

const listOf = (value: unknown): ReadonlyArray<Fields> =>
  Arr.isArray(value)
    ? Arr.filter(value, (entry): entry is Fields => typeof entry === "object")
    : [];

const checkpointsOf = (body: Fields): ReadonlyArray<Fields> =>
  Arr.flatMap(listOf(body["categories"]), (category) => listOf(category["checkpoints"]));

const failingCheckpoint = (body: Fields): Fields | undefined =>
  Option.getOrUndefined(
    Arr.findFirst(checkpointsOf(body), (checkpoint) => checkpoint["id"] === FAILING),
  );

const seeded = completedScan(DOMAIN, completeResult([FAILING]));

describe("GET /api/v1/scan/{domain}", () => {
  it.live("merges the legacy fields with the canonical v3 report", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* seeded;
        const { status, body } = yield* getJson(`/api/v1/scan/${DOMAIN}`);
        expect(status).toBe(200);
        expect(body).toMatchObject({
          id: scanId,
          domain: DOMAIN,
          schema_version: "3",
          contract_version: "3.2",
          report_url: `/en/scan/${DOMAIN}`,
          scan_duration_ms: expect.any(Number),
          browser_tasks: [],
          browser_journeys: { experimental: true, included_in_score: false, evidence: [] },
        });
        const weights = Arr.map(listOf(body["categories"]), (category) => category["weight"]);
        expect(weights).toEqual([...weights].sort((left, right) => Number(right) - Number(left)));
        for (const category of listOf(body["categories"])) {
          expect(category["id"]).toBe(category["category"]);
          expect(category).toHaveProperty("applicable");
        }
        expect(failingCheckpoint(body)).toMatchObject({
          status: "fail",
          details: `Missing on ${DOMAIN}.`,
          code_example: "example",
          legacy_id: FAILING,
          profile_applicability: [],
        });
        expect(failingCheckpoint(body)).not.toHaveProperty("contract");
      }),
    ),
  );

  it.live("keeps fail and partial checkpoints for checkpoints=failing, after the merge", () =>
    run(
      Effect.gen(function* () {
        yield* seeded;
        const all = yield* getJson(`/api/v1/scan/${DOMAIN}`);
        const failing = yield* getJson(`/api/v1/scan/${DOMAIN}?checkpoints=failing`);
        expect(Arr.map(checkpointsOf(failing.body), (checkpoint) => checkpoint["id"])).toEqual([
          FAILING,
        ]);
        expect(failing.body["issues"]).toEqual(all.body["issues"]);
      }),
    ),
  );

  it.live("adds the contract for include=contract and ignores unknown values", () =>
    run(
      Effect.gen(function* () {
        yield* seeded;
        const contract = yield* getJson(`/api/v1/scan/${DOMAIN}?include=contract`);
        expect(failingCheckpoint(contract.body)?.["contract"]).toMatchObject({ status: "fail" });
        const all = yield* getJson(`/api/v1/scan/${DOMAIN}`);
        const unknown = yield* getJson(
          `/api/v1/scan/${DOMAIN}?checkpoints=passing&include=everything`,
        );
        expect(unknown.body).toEqual(all.body);
      }),
    ),
  );
});

describe("POST /api/v1/scan in cooldown", () => {
  it.live("answers the report of the recent scan", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* seeded;
        const response = yield* serve(
          new Request(`${BASE}/api/v1/scan`, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ url: `https://${DOMAIN}` }),
          }),
        );
        expect(response.status).toBe(200);
        expect(yield* bodyOf(response)).toMatchObject({
          id: scanId,
          schema_version: "3",
          browser_tasks: [],
        });
      }),
    ),
  );
});

describe("GET /api/v1/rankings", () => {
  it.live("lists the legacy shape with the ranking headline, without browser runs", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* seeded;
        const { status, body } = yield* getJson("/api/v1/rankings");
        expect(status).toBe(200);
        expect(body).toMatchObject({ total: 1, page: 1, per_page: 25, total_pages: 1 });
        const [entry] = listOf(body["entries"]);
        expect(entry).toMatchObject({
          id: scanId,
          domain: DOMAIN,
          status: "completed",
          methodology_version: currentMethodologyVersion,
          completed_at: expect.any(String),
        });
        expect(entry).not.toHaveProperty("browser_tasks");
        expect(entry).not.toHaveProperty("schema_version");
        expect(failingCheckpoint(entry ?? {})).toMatchObject({ details: `Missing on ${DOMAIN}.` });
        const profiles = Record.values(fieldsOf(entry?.["profiles"]));
        expect(profiles).not.toHaveLength(0);
        for (const result of profiles) {
          expect(Arr.sort(Record.keys(fieldsOf(result)), Order.String)).toEqual([
            "applicable",
            "completeness",
            "grade",
            "score",
          ]);
        }
      }),
    ),
  );

  it.live("refuses a search that is not a string", () =>
    run(
      Effect.gen(function* () {
        const { status, body } = yield* getJson("/api/v1/rankings?search[]=x");
        expect(status).toBe(400);
        expect(body).toMatchObject({ error: "bad_request" });
      }),
    ),
  );
});
