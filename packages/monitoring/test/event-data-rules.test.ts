/**
 * The limits of the timeline data and of the scan evidence. No event may
 * hold a raw address, and no broken scan document may read as a regression.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import {
  accessEmailChangedEvent,
  alertsUpdatedEvent,
  baselineUpdatedEvent,
  isSafeEventData,
  maskEmail,
  opaqueKey,
  ownershipVerifiedEvent,
} from "../src/EventData.ts";
import { jsonString } from "../src/Json.ts";
import { checkOptions, eligibleBaselines } from "../src/RecommendedBaseline.ts";
import { loadScanEvidence } from "../src/ScanEvidence.ts";
import { completedScan, DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer } from "./support.ts";

describe("Event data rules", () => {
  it("refuses data for an event without data and a wrong value for each other kind", () => {
    const safe = (kind: Parameters<typeof isSafeEventData>[0], data: unknown) =>
      isSafeEventData(kind, data);
    for (const kind of ["ownership_lost", "monitoring_paused", "monitoring_resumed"] as const) {
      expect([kind, safe(kind, {}), safe(kind, { note: "x" })]).toEqual([kind, true, false]);
    }
    expect([safe("ownership_lost", null), safe("ownership_lost", [])]).toEqual([false, false]);
    expect(safe("ownership_verified", { method: "file" })).toBe(true);
    expect(safe("ownership_verified", { method: "email" })).toBe(false);
    expect(safe("schedule_updated", { schedule: "daily" })).toBe(true);
    expect(safe("schedule_updated", { schedule: "weekly" })).toBe(true);
    expect(safe("schedule_updated", { schedule: "hourly" })).toBe(false);
    expect(safe("schedule_updated", { schedule: "daily", note: "x" })).toBe(false);
    const baseline = { baseline_date: "2026-08-13", policy_version: 1 };
    expect(safe("baseline_updated", baseline)).toBe(true);
    expect(safe("baseline_updated", { ...baseline, policy_version: 0 })).toBe(false);
    expect(safe("baseline_updated", { ...baseline, policy_version: 1.5 })).toBe(false);
    expect(safe("baseline_updated", { ...baseline, baseline_date: "x2026-08-13" })).toBe(false);
    expect(safe("baseline_updated", { ...baseline, baseline_date: "2026-08-13x" })).toBe(false);
    expect(safe("baseline_updated", { ...baseline, note: "x" })).toBe(false);
  });

  it("accepts a masked recipient only and binds it to an e-mail channel", () => {
    const alerts = (data: Record<string, unknown>) => isSafeEventData("alerts_updated", data);
    const email = { action: "removed", delivery_method: "email" };
    expect(alerts({ ...email, masked_recipient: "o***@example.com" })).toBe(true);
    expect(alerts({ ...email, action: "changed", masked_recipient: "o***@example.com" })).toBe(
      false,
    );
    expect(alerts(email)).toBe(false);
    expect(alerts({ action: "added", delivery_method: "webhook" })).toBe(true);
    expect(alerts({ action: "added", delivery_method: "sms" })).toBe(false);
    const recipient = (value: unknown) =>
      isSafeEventData("access_email_changed", { masked_recipient: value });
    for (const value of ["o***@", "o**@example.com", "a@b***@example.com", "o***@a b", 7]) {
      expect([value, recipient(value)]).toEqual([value, false]);
    }
    const host = (length: number) => `o***@${Str.repeat(length)("a")}`;
    expect([recipient(host(315)), recipient(host(316))]).toEqual([true, false]);
  });

  it.effect("builds data that passes the rule of its kind", () =>
    Effect.gen(function* () {
      const channel = { id: "channel", target: "owner@example.com" };
      const added = yield* alertsUpdatedEvent({ ...channel, kind: "email" }, "added");
      expect(added).toEqual({
        kind: "alerts_updated",
        eventKey: yield* opaqueKey("alerts-added", "channel"),
        data: {
          action: "added",
          delivery_method: "email",
          masked_recipient: "o***@example.com",
        },
      });
      const removed = yield* alertsUpdatedEvent({ ...channel, kind: "webhook" }, "removed");
      expect(removed).toEqual({
        kind: "alerts_updated",
        eventKey: yield* opaqueKey("alerts-removed", "channel"),
        data: { action: "removed", delivery_method: "webhook" },
      });
      const changed = yield* accessEmailChangedEvent("setup", "new@example.com");
      expect(changed).toEqual({
        kind: "access_email_changed",
        eventKey: yield* opaqueKey("access-email", "setup"),
        data: { masked_recipient: "n***@example.com" },
      });
      const others = [
        ownershipVerifiedEvent(3, "dns"),
        ownershipVerifiedEvent(3, null),
        baselineUpdatedEvent(2, "2026-08-13"),
      ];
      expect(others).toEqual([
        { kind: "ownership_verified", eventKey: "ownership:3:verified", data: { method: "dns" } },
        { kind: "ownership_verified", eventKey: "ownership:3:verified", data: { method: "file" } },
        {
          kind: "baseline_updated",
          eventKey: "policy:2",
          data: { baseline_date: "2026-08-13", policy_version: 2 },
        },
      ]);
      for (const event of [added, removed, changed, ...others]) {
        expect([event.kind, isSafeEventData(event.kind, event.data)]).toEqual([event.kind, true]);
      }
    }),
  );

  it("hides an address without a name or a domain and cuts a long domain at 320 bytes", () => {
    expect([maskEmail("owner"), maskEmail("owner@"), maskEmail("")]).toEqual([
      "hidden",
      "hidden",
      "hidden",
    ]);
    expect(maskEmail(`a@${Str.repeat(400)("b")}`)).toBe(`a***@${Str.repeat(315)("b")}`);
    // "é" takes two bytes: 157 of them use 314 of the 315 bytes.
    expect(maskEmail(`a@${Str.repeat(400)("é")}`)).toBe(`a***@${Str.repeat(157)("é")}`);
  });
});

describe("JSON text of a string", () => {
  it("escapes as Jason does, because the subscription id is a hash of the text", () => {
    expect(jsonString('a"\\\b\f\n\r\t/é😀')).toBe(String.raw`"a\"\\\b\f\n\r\t/é😀"`);
    expect(jsonString("\u0000\u001f \u007f")).toBe('"\\u0000\\u001F \u007f"');
  });
});

describe("Baseline options", () => {
  const checkpoint = (checkpointId: string, status: string) => ({
    checkpointId,
    status,
    name: null,
    why: null,
    recommendation: null,
  });

  it("offers each stable check in number order and selects no failed check", () => {
    const options = checkOptions(
      [
        checkpoint("1.3", "fail"),
        checkpoint("1.1", "partial"),
        checkpoint("99.1", "pass"),
        { ...checkpoint("1.2", "pass"), name: "Name", category: "discovery" },
      ],
      "2026-10-30",
    );
    expect(options).toEqual([
      {
        id: "1.1",
        name: null,
        category: null,
        minimumStatus: "partial",
        selected: true,
        eligible: true,
      },
      {
        id: "1.2",
        name: "Name",
        category: "discovery",
        minimumStatus: "pass",
        selected: true,
        eligible: true,
      },
      {
        id: "1.3",
        name: null,
        category: null,
        minimumStatus: "fail",
        selected: false,
        eligible: false,
      },
    ]);
    const ids = ["3.10", "1.13", "3.9", "1.2", "3.11", "1.1", "2.1"];
    const sorted = checkOptions(
      Arr.map(ids, (id) => checkpoint(id, "pass")),
      "2026-10-30",
    );
    expect(Arr.map(sorted, (option) => option.id)).toEqual([
      "1.1",
      "1.2",
      "1.13",
      "2.1",
      "3.9",
      "3.10",
      "3.11",
    ]);
    expect(
      checkOptions([checkpoint("1.1", "skip"), checkpoint("1.2", "missing")], "2026-10-30"),
    ).toEqual([]);
  });

  it("selects the score checks and the access gate of 2027-01, and only offers the hygiene checks", () => {
    const ids = ["ia.semantic-structure", "5.1", "1.8", "1.1", "1.4", "2.1"];
    const choices = (version: string) =>
      Arr.map(
        checkOptions(
          Arr.map(ids, (id) => checkpoint(id, "pass")),
          version,
        ),
        (option) => [option.id, option.eligible, option.selected],
      );
    expect(choices("2027-01")).toEqual([
      ["1.1", true, true],
      ["1.8", true, true],
      ["5.1", true, false],
      ["ia.semantic-structure", true, true],
    ]);
    expect(choices("2026-10-30")).toEqual([
      ["1.1", true, true],
      ["1.8", true, true],
      ["2.1", true, true],
      ["5.1", true, true],
    ]);
  });

  it.effect("marks a baseline as old after 30 days, not at 30 days", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("old-baseline.example.com");
      const now = 60 * DAY;
      const first = yield* completedScan(setup.website, {
        at: now - 30 * DAY - 1,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      const second = yield* completedScan(setup.website, {
        at: now - 30 * DAY,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      const third = yield* completedScan(setup.website, { at: now, score: 80, checkpoints: [] });
      const list = yield* eligibleBaselines(setup.website.id);
      const stale = new Map(Arr.map(list, (item) => [item.scan.id, item.stale] as const));
      expect(Arr.map([first, second, third], (scan) => stale.get(scan.id))).toEqual([
        true,
        false,
        false,
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Scan evidence", () => {
  it.effect("reads the document of a completed scan and refuses one out of shape", () =>
    Effect.gen(function* () {
      const store = yield* ScanDocumentStore;
      const setup = yield* verifiedSite("evidence.example.com");
      const evidence = yield* loadScanEvidence(setup.baseline.id);
      expect(evidence).toMatchObject({
        id: setup.baseline.id,
        status: "completed",
        overallScore: 80,
        scoreComponents: { stable_core: { score: 80 } },
        profileResults: {},
      });
      expect(evidence.checkpoints).toEqual([
        {
          checkpointId: "1.1",
          category: "discovery",
          status: "pass",
          name: "Check 1.1",
          why: null,
          recommendation: null,
        },
        {
          checkpointId: "1.3",
          category: "discovery",
          status: "pass",
          name: "Check 1.3",
          why: null,
          recommendation: null,
        },
      ]);
      const read = (document: unknown) =>
        loadScanEvidence(setup.baseline.id).pipe(
          Effect.provideService(ScanDocumentStore, {
            ...store,
            get: () => Effect.succeed(document),
          }),
        );
      const document = (checkpoints: ReadonlyArray<unknown>) => ({
        scan: {},
        categories: [{ checkpoints }],
      });
      const check = { checkpoint_id: "1.1", status: "pass" };
      expect(yield* read(document([check]))).toMatchObject({
        scoreComponents: null,
        profileResults: null,
      });
      for (const broken of [{}, { scan: {} }, document([{ status: "pass" }])]) {
        expect(yield* Effect.flip(read(broken))).toMatchObject({
          _tag: "@isagentready/db/ScanDocumentError",
          reason: "invalid",
          scanId: setup.baseline.id,
        });
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("reads the row of a scan without a document", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const setup = yield* verifiedSite("evidence-row.example.com");
      const read = (stable: number | null) =>
        loadScanEvidence(setup.baseline.id).pipe(
          Effect.provideService(Scanning, {
            ...scanning,
            getScan: () =>
              Effect.succeedSome({
                ...setup.baseline,
                document_sha256: null,
                stable_core_score: stable,
              }),
          }),
        );
      expect(yield* read(61)).toMatchObject({
        scoreComponents: { stable_core: { score: 61 } },
        profileResults: null,
        checkpoints: [],
      });
      expect((yield* read(null)).scoreComponents).toBeNull();
      expect(
        (yield* Effect.flip(loadScanEvidence("00000000-0000-4000-8000-000000000000")))._tag,
      ).toBe("@isagentready/monitoring/NotFound");
    }).pipe(Effect.provide(flowLayer)),
  );
});
