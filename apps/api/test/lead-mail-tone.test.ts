/**
 * The tone of the report mail: the colour that the methodology version of
 * the stored scan gives to its score.
 */
import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { LeadMailContent } from "@isagentready/leads/Jobs";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import { DownloadSecrets } from "../src/rendering/services.ts";
import { leadMailContentLayer } from "../src/reportMail/content.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import { leadsLayer, reportRequest, SECRET } from "./support/rendering.ts";
import { completedWorkflowScan, completeResult } from "./support/results.ts";

const run = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.flatMap(makeRecorder, (recorder) =>
    Effect.provide(body, leadsLayer.pipe(Layer.provideMerge(testServices(recorder)))),
  );

/** The mail data of a report of the scan. `edit` changes the stored document that the mail reads. */
const mailData = (scanId: string, edit: (document: unknown) => unknown = (document) => document) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const request = yield* reportRequest(scanId);
    yield* scanning.completeReportRequest(request.id, {
      filePath: "ready.pdf",
      fileSizeBytes: 10,
    });
    const report = Option.getOrThrow(
      yield* scanning.getReportForScanAndLead(scanId, request.lead_id),
    );
    const store = yield* ScanDocumentStore;
    const content = leadMailContentLayer("https://reports.example").pipe(
      Layer.provide(
        Layer.merge(
          Layer.succeed(DownloadSecrets, [SECRET]),
          Layer.succeed(ScanDocumentStore, {
            ...store,
            get: (id, sha256) => Effect.map(store.get(id, sha256), edit),
          }),
        ),
      ),
    );
    return yield* Effect.flatMap(LeadMailContent, (service) => service.report(report, "en")).pipe(
      Effect.provide(content),
    );
  });

/** The stored document of a scan of an Elixir version: no snapshot, and the score of the scan. */
const elixirDocument =
  (score: number) =>
  (document: unknown): unknown =>
    Predicate.isObject(document) && Predicate.isObject(document["scan"])
      ? {
          ...document,
          public_snapshot: null,
          scan: {
            ...document["scan"],
            methodology_version: "2026-08-24",
            overall_score: score,
            letter_grade: "B",
          },
        }
      : document;

describe("the tone of the report mail", () => {
  it.effect.each([
    { score: 75, tone: "success", failing: ["1.2", "3.1", "3.6"] },
    { score: 74, tone: "warning", failing: ["1.2", "1.5", "3.13"] },
    { score: 60, tone: "warning", failing: ["1.2", "1.5", "1.1", "1.3", "3.2", "3.6"] },
    { score: 59, tone: "danger", failing: ["1.2", "1.5", "1.1", "1.3", "1.13"] },
  ])("gives a 2027-01 scan with a score of $score the tone $tone", ({ score, tone, failing }) =>
    run(
      Effect.gen(function* () {
        const scanId = yield* completedWorkflowScan("site.example.com", completeResult(failing));
        expect(yield* mailData(scanId)).toMatchObject({ score, tone });
      }),
    ),
  );

  it.effect.each([
    { score: 70, tone: "success" },
    { score: 69, tone: "warning" },
    { score: 40, tone: "warning" },
    { score: 39, tone: "danger" },
  ])("gives an older scan with a score of $score the tone $tone", ({ score, tone }) =>
    run(
      Effect.gen(function* () {
        const scanId = yield* completedWorkflowScan("site.example.com", completeResult());
        expect(yield* mailData(scanId, elixirDocument(score))).toMatchObject({ score, tone });
      }),
    ),
  );

  it.effect("gives a scan without a score the neutral tone", () =>
    run(
      Effect.gen(function* () {
        const scanId = yield* completedWorkflowScan("site.example.com", completeResult(["1.8"]));
        expect(yield* mailData(scanId)).toMatchObject({ score: null, tone: "neutral" });
      }),
    ),
  );
});
