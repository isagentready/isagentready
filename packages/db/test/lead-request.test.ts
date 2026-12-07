import * as Arr from "effect/Array";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Leads } from "../src/Leads.ts";
import { Scanning } from "../src/Scanning.ts";
import { website, pendingScan } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

it.effect("only the lead on a pending request can verify that request", () =>
  Effect.gen(function* () {
    const leads = yield* Leads;
    const scans = yield* Scanning;
    const owner = (yield* leads.findOrCreate({ email: "reader@example.com" })).lead;
    const other = (yield* leads.findOrCreate({ email: "other@example.com" })).lead;
    const scan = yield* pendingScan((yield* website("report.example")).id);
    const request = yield* scans.requestReport({ leadId: owner.id, scanId: scan.id, locale: "nl" });
    expect(Option.isNone(yield* leads.verifyRequest(other.id, request.id))).toBe(true);
    expect(Option.getOrThrow(yield* leads.get(other.id)).email_verified_at).toBeNull();
    const results = yield* Effect.all(
      [leads.verifyRequest(owner.id, request.id), leads.verifyRequest(owner.id, request.id)],
      { concurrency: 2 },
    );
    expect(Arr.map(results, (result) => Option.getOrNull(result)?.id)).toEqual([
      request.id,
      request.id,
    ]);
    expect(Option.getOrThrow(yield* leads.get(owner.id)).email_verified_at).not.toBeNull();
    yield* scans.completeReportRequest(request.id, { filePath: "test.pdf", fileSizeBytes: 10 });
    expect(Option.isNone(yield* leads.verifyRequest(owner.id, request.id))).toBe(true);
  }).pipe(Effect.provide(withDatabase(Layer.merge(Leads.layer, Scanning.layer)))),
);
