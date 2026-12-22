/**
 * The shared steps of the MCP event tests: subscription parameters and an
 * active subscription with one queued regression event.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { Monitoring } from "@isagentready/db/Monitoring";
import { evaluateRun } from "../src/Evaluation.ts";
import { encryptSigningKey } from "../src/EventSecret.ts";
import { subscriptionId as identityId } from "../src/McpSubscriptions.ts";
import { MonitoringSecrets } from "../src/Secrets.ts";
import { completedScan, DAY, type VerifiedSite, verifiedSite } from "./fixtures.ts";
import type { flowLayer } from "./support.ts";

type Flow = Layer.Success<typeof flowLayer>;

/** The current signing key of the subscription. */
export const KEY: Uint8Array = new Uint8Array(32).fill(5);
export const SECRET = `whsec_${Base64.encode(KEY)}`;
export const CALLBACK = "https://agent.example/events";

/** The parameters of a regression subscription of a site. */
export const subscribeParams = (
  siteId: string,
  extra: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> => ({
  name: "monitoring.regression",
  arguments: { site_id: siteId },
  delivery: { mode: "webhook", url: CALLBACK, secret: SECRET },
  ...extra,
});

/** The parameters of an unsubscribe of the regression event. */
export const unsubscribeParams = (siteId: string): Readonly<Record<string, unknown>> => ({
  name: "monitoring.regression",
  arguments: { site_id: siteId },
  delivery: { mode: "webhook", url: CALLBACK },
});

/**
 * A verified site with an active regression subscription (signing key
 * `KEY`, or `ciphertext`), and an evaluated run whose regression queued
 * one MCP delivery. The clock stands at day 3.
 */
export const queuedRegression = (
  domain: string,
  ciphertext?: Uint8Array,
): Effect.Effect<
  { readonly setup: VerifiedSite; readonly deliveryId: string; readonly subscriptionId: string },
  unknown,
  Flow
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const setup = yield* verifiedSite(domain);
    const sealed =
      ciphertext ?? (yield* encryptSigningKey((yield* MonitoringSecrets).eventSecretKeys, KEY));
    // The id that `subscribe` derives, so `unsubscribe` finds the row.
    const subscriptionId = yield* identityId({
      siteId: setup.site.id,
      tokenDigest: setup.site.management_token_digest,
      url: CALLBACK,
      name: "monitoring.regression",
    });
    yield* sql`INSERT INTO mcp_event_subscriptions (id, monitored_site_id, event_name, callback_url,
        principal_digest, secret_ciphertext, expires_at, activated_at, verified_at, status, inserted_at, updated_at)
      VALUES (${subscriptionId}, ${setup.site.id}, 'monitoring.regression', ${CALLBACK},
        ${setup.site.management_token_digest}, ${sealed}, ${100 * DAY}, 0, 0, 'active', 0, 0)`;
    const scan = yield* completedScan(setup.website, {
      at: 2 * DAY,
      score: 70,
      checkpoints: [["1.1", "fail"]],
    });
    const monitoring = yield* Monitoring;
    const { run } = yield* monitoring.scheduleSite({
      site: Option.getOrThrow(yield* monitoring.getSite(setup.site.id)),
      methodologyVersion: "2026-10-30",
      nextRunAt: 3 * DAY,
      reuseScanId: scan.id,
    });
    const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
    const queued = evaluated.kind === "evaluated" ? evaluated.mcpDeliveries : [];
    const deliveryId = Option.getOrElse(
      Option.map(Arr.head(queued), (row) => row.id),
      () => "",
    );
    return { setup, deliveryId, subscriptionId };
  });
