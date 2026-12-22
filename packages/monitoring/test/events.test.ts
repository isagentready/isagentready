import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Scanning } from "@isagentready/db/Scanning";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";
import { projectDashboard, loadDashboard } from "../src/Dashboard.ts";
import { deliverMcpEvent } from "../src/Deliveries.ts";
import { alertEmail, accessEmail } from "../src/Emails.ts";
import { listEvents, subscribe, unsubscribe } from "../src/McpSubscriptions.ts";
import { MonitoringConfig } from "../src/Services.ts";
import { checkOptions, eligibleBaselines } from "../src/RecommendedBaseline.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import {
  CALLBACK,
  queuedRegression,
  SECRET,
  subscribeParams,
  unsubscribeParams,
} from "./mcp-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

/** Echoes the challenge of the next verification request. */
const echo = Effect.gen(function* () {
  const harness = yield* Harness;
  yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ status: 200, body: "{}" }]]]));
});

describe("MCP event subscriptions", () => {
  // Port of events_test.exs subscribe, list and unsubscribe cases.
  it.effect("verifies the callback, stores the subscription and revokes it", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site, token } = yield* verifiedSite("mcp.example.com");
      yield* TestClock.setTime(10 * DAY);
      expect((yield* listEvents({ token })).events).toHaveLength(2);
      expect((yield* Effect.flip(listEvents({ token: "wrong" })))._tag).toBe(
        "@isagentready/monitoring/NotFound",
      );
      // A receiver that does not echo the challenge refuses the subscription.
      yield* echo;
      expect(
        yield* Effect.flip(subscribe({ params: subscribeParams(site.id), token })),
      ).toMatchObject({
        reason: "challenge_failed",
      });
      yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ echo: true }]]]));
      const first = yield* subscribe({ params: subscribeParams(site.id, { ttlMs: 1 }), token });
      expect(first).toMatchObject({
        cursor: null,
        truncated: false,
        refreshBefore: expect.stringMatching(/^1970-01-11T00:01:00/),
      });
      const requests = (yield* Ref.get(harness.requests)).length;
      // A refresh with the same key inside 5 minutes reuses the verification.
      const again = yield* subscribe({ params: subscribeParams(site.id), token });
      expect(again["id"]).toBe(first["id"]);
      expect(yield* Ref.get(harness.requests)).toHaveLength(requests);
      expect(yield* unsubscribe({ params: unsubscribeParams(site.id), token })).toEqual({});
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`SELECT status FROM mcp_event_subscriptions`;
      expect(rows).toEqual([{ status: "revoked" }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses unknown events, other delivery modes and extra keys", () =>
    Effect.gen(function* () {
      const { site, token } = yield* verifiedSite("mcp-params.example.com");
      yield* TestClock.setTime(10 * DAY);
      const fail = (params: unknown) => Effect.flip(subscribe({ params, token }));
      expect(yield* fail(subscribeParams(site.id, { name: "monitoring.other" }))).toMatchObject({
        reason: "event_not_found",
      });
      expect(
        yield* fail({
          ...subscribeParams(site.id),
          delivery: { mode: "sse", url: CALLBACK, secret: SECRET },
        }),
      ).toMatchObject({
        reason: "unsupported_delivery",
      });
      expect(yield* fail(subscribeParams(site.id, { extra: 1 }))).toMatchObject({
        reason: "invalid_params",
      });
      expect(
        yield* fail({
          ...subscribeParams(site.id),
          delivery: { mode: "webhook", url: "http://agent.example/e", secret: SECRET },
        }),
      ).toMatchObject({
        reason: "invalid_params",
      });
      expect(
        yield* fail({
          ...subscribeParams(site.id),
          delivery: { mode: "webhook", url: CALLBACK, secret: "whsec_short" },
        }),
      ).toMatchObject({
        reason: "invalid_params",
      });
      expect(
        (yield* Effect.flip(subscribe({ params: subscribeParams(site.id), token: "x" })))._tag,
      ).toBe("@isagentready/monitoring/NotFound");
      expect(yield* unsubscribe({ params: unsubscribeParams(site.id), token })).toEqual({});
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("delivers a regression event once with the Standard Webhooks headers", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { deliveryId: mcpId } = yield* queuedRegression("mcp-delivery.example.com");
      yield* Ref.set(harness.replies, new Map([[CALLBACK, [{ status: 202 }]]]));
      yield* TestClock.setTime(3 * DAY);
      expect(yield* deliverMcpEvent({ deliveryId: mcpId, attempt: 1 })).toEqual({
        kind: "done",
        status: "delivered",
      });
      expect(yield* deliverMcpEvent({ deliveryId: mcpId, attempt: 2 })).toEqual({
        kind: "done",
        status: "final",
      });
      const [request] = yield* Ref.get(harness.requests);
      const options = request === undefined ? undefined : request.options;
      const names = Arr.map(options === undefined ? [] : (options.headers ?? []), ([name]) => name);
      expect(names).toEqual(
        expect.arrayContaining([
          "webhook-id",
          "webhook-timestamp",
          "webhook-signature",
          "x-mcp-subscription-id",
        ]),
      );
      const body = typeof options?.body === "string" ? options.body : "";
      expect(body).toContain(
        '"report_url":"https://isagentready.test/en/scan/mcp-delivery.example.com"',
      );
      expect(body).not.toContain(CALLBACK);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Dashboard", () => {
  // Port of dashboard_projection_test.exs state cases.
  it.effect("projects the setup states and a regression with its delivery", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("dashboard.example.com", { schedule: null });
      const unscheduled = projectDashboard(yield* loadDashboard({ siteId: setup.site.id }));
      expect([unscheduled.state, unscheduled.statusDescriptor.primaryAction]).toEqual([
        "configure_alerts",
        "choose_check_frequency",
      ]);
      expect(Arr.map(unscheduled.checklist, (item) => [item.labelKey, item.complete])).toEqual([
        ["site_management_confirmed", true],
        ["starting_point_chosen", true],
        ["email_notifications_active", false],
        ["scheduled_checks_active", false],
      ]);
      const reverify = projectDashboard(yield* loadDashboard({ siteId: setup.site.id }), {
        capability: "reverify",
      });
      expect([reverify.state, reverify.nextCheckAt]).toEqual(["ownership_lost", null]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("E-mails and baselines", () => {
  it.effect("builds an alert e-mail with escaped text and a link to the dashboard", () =>
    Effect.gen(function* () {
      const email = yield* alertEmail({
        to: "owner@example.com",
        alert: { kind: "regression", payload: {}, inserted_at: 0 },
        site: { id: "site-1", locale: "nl" },
        domain: "<b>evil</b>.example",
      });
      expect(email.subject).toContain("<b>evil</b>.example");
      expect(email.html).toContain("&lt;b&gt;evil&lt;/b&gt;.example");
      expect(email.html).not.toContain("<b>evil</b>");
      expect(email.text).toContain("https://isagentready.test/nl/monitoring/site-1");
      const access = yield* accessEmail({
        to: "o@example.com",
        locale: "en",
        purpose: "setup",
        rawToken: "iar_access_x",
      });
      expect(access.text).toContain("/en/monitoring/access?token=iar_access_x");
      expect(access.subject).toBe("Confirm your monitoring email");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("lists the selectable stable checks of recent scans", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("baseline.example.com", { schedule: null });
      const list = yield* eligibleBaselines(setup.website.id);
      expect(Arr.map(list, (item) => item.scan.id)).toContain(setup.baseline.id);
      const options = checkOptions(
        [
          { checkpointId: "1.2", status: "fail", name: null, why: null, recommendation: null },
          { checkpointId: "1.1", status: "pass", name: null, why: null, recommendation: null },
          { checkpointId: "1.3", status: "skip", name: null, why: null, recommendation: null },
        ],
        "2026-10-30",
      );
      expect(Arr.map(options, (option) => [option.id, option.selected])).toEqual([
        ["1.1", true],
        ["1.2", false],
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );
  // Port of recommended_baseline_test.exs: a newer failed scan does not hide an older completed
  // scan, and a scan older than 30 days is marked old.
  it.effect("keeps an older completed scan behind a newer failed scan and marks it old", () =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const setup = yield* verifiedSite("baseline-old.example.com", { schedule: null });
      yield* TestClock.setTime(2 * DAY);
      const [failed] = yield* scanning.createScans(
        [{ kind: "fresh", websiteId: setup.website.id }],
        {
          methodologyVersion: currentMethodologyVersion,
          cooldownMs: 0,
        },
      );
      if (failed !== undefined) {
        yield* scanning.markRunning(failed.id);
        yield* scanning.failScan(failed.id, "fetch failed");
      }
      yield* TestClock.setTime(31 * DAY + 1000);
      const list = yield* eligibleBaselines(setup.website.id);
      expect(Arr.map(list, (item) => [item.scan.id, item.stale])).toEqual([
        [setup.baseline.id, true],
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("reads 2027-01 scan documents with long stable checkpoint ids", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("long-id.example.com", {
        schedule: null,
        checkpoints: [
          ["1.1", "pass"],
          ["ia.semantic-structure", "pass"],
        ],
      });
      const list = yield* eligibleBaselines(setup.website.id);
      expect(Arr.map(list, (item) => item.scan.id)).toContain(setup.baseline.id);
      const found = Option.getOrUndefined(
        Arr.findFirst(list, (item) => item.scan.id === setup.baseline.id),
      );
      expect(Arr.map(found?.checks ?? [], (check) => check.id)).toContain("1.1");
    }).pipe(Effect.provide(flowLayer)),
  );
});
