/**
 * The shared steps of the alert tests: verified channels, a run with a
 * completed scan, and the queued deliveries of its evaluation.
 */
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringRunRow } from "@isagentready/db/Rows";
import type { EvaluationOutcome } from "../src/Evaluation.ts";
import { completedScan, DAY, type VerifiedSite } from "./fixtures.ts";
import type { flowLayer } from "./support.ts";

type Flow = Layer.Success<typeof flowLayer>;

/** The URL of the webhook channel. */
export const HOOK = "https://receiver.example/hook";

/** The id of the new delivery of a kind, or an empty id. */
export const deliveryId = (outcome: EvaluationOutcome, kind: "email" | "webhook"): string =>
  outcome.kind === "evaluated"
    ? Option.getOrElse(
        Option.map(
          Arr.findFirst(outcome.deliveries, (row) => row.kind === kind),
          (row) => row.id,
        ),
        () => "",
      )
    : "";

/** Adds a verified e-mail channel and a verified webhook channel. */
export const channels = (siteId: string): Effect.Effect<void, unknown, Flow> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
        secret_version, access_managed, verified_at, inserted_at, updated_at)
      VALUES (${uuidV4Unsafe()}, ${siteId}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
        'owner@example.com', 'verified', 1, 0, 1, 1, 1),
        (${uuidV4Unsafe()}, ${siteId}, ${uuidV4Unsafe()}, 'webhook', ${HOOK}, ${HOOK}, 'verified', 1, 0, 1, 1, 1)`;
  });

/** Schedules the due slot of a site at `at` and completes its scan with the checkpoints. */
export const runWithScan = (
  setup: VerifiedSite,
  at: number,
  checkpoints: ReadonlyArray<readonly [string, "pass" | "partial" | "fail" | "skip"]>,
  score = 80,
  ruleRevision?: number,
): Effect.Effect<MonitoringRunRow, unknown, Flow> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE monitored_sites SET next_run_at = ${at}, schedule = 'daily' WHERE id = ${setup.site.id}`;
    const scan = yield* completedScan(setup.website, {
      at,
      score,
      checkpoints,
      ...(ruleRevision === undefined ? {} : { ruleRevision }),
    });
    const site = Option.getOrThrow(yield* monitoring.getSite(setup.site.id));
    const { run } = yield* monitoring.scheduleSite({
      site,
      methodologyVersion: "2026-10-30",
      nextRunAt: at + DAY,
      reuseScanId: scan.id,
    });
    return run;
  });
