/**
 * The view of the monitoring pages for each state of a site: the proof, the
 * starting point, the selected checks, the results and the kind of session.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Order from "effect/Order";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoringView } from "@isagentready/monitoring-page/model";
import { DAY } from "../../../packages/monitoring/test/fixtures.ts";
import { flowLayer } from "../../../packages/monitoring/test/support.ts";
import type { ActionInput } from "../src/monitoringWeb/actions.ts";
import { act, pagePorts, scanOf, openSetup, provenSite, view } from "./support/monitoringWeb.ts";

const byId = Order.mapInput(Order.String, (check: { readonly id: string }) => check.id);

type SiteViewOf = Extract<MonitoringView, { readonly _tag: "Site" }>;

/** A verified site, the form posts of its owner, and its page. */
const ownerPage = (domain: string) =>
  Effect.gen(function* () {
    const ports = yield* pagePorts;
    const { token, siteId } = yield* provenSite(ports, domain);
    const run = (action: ActionInput["action"], fields: ActionInput["fields"] = {}) =>
      act(ports, { action, fields, sessionToken: token, siteId });
    const page = Effect.flatMap(view(token, siteId), (answer): Effect.Effect<SiteViewOf> =>
      answer.view._tag === "Site" ? Effect.succeed(answer.view) : Effect.die(answer.view._tag),
    );
    return { ports, token, siteId, run, page };
  });

/** A site with a starting point and no activation. */
const pageWithBaseline = (domain: string, at?: number) =>
  Effect.gen(function* () {
    const owner = yield* ownerPage(domain);
    const baseline = yield* scanOf(
      domain,
      [
        ["1.1", "pass"],
        ["1.3", "partial"],
        ["1.4", "pass"],
      ],
      at,
    );
    yield* owner.run("choose_baseline", {
      scan: baseline.id,
      selected_checks: ["1.1", "1.3"],
    });
    return { ...owner, baseline };
  });

/**
 * Stores one run of the site on its policy, with the fields that the
 * evaluation writes: a failed scan is an `error`, and only a changed
 * methodology is `neutral`. The runs of a site have their own scan each, and
 * the highest `at` is the latest run.
 */
const storeRun = (
  siteId: string,
  run: {
    readonly scanId: string;
    readonly at: number;
    readonly status: "awaiting_scan" | "evaluated" | "scan_failed";
    readonly conclusion?: "success" | "failure" | "neutral" | "error";
    readonly result?: string;
  },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidV4Unsafe();
    const evaluatedAt = run.status === "awaiting_scan" ? null : run.at + 7;
    const conclusion = run.status === "scan_failed" ? "error" : (run.conclusion ?? null);
    yield* sql`INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id,
        scheduled_for, status, conclusion, methodology_changed, result, evaluated_at, inserted_at, updated_at)
      SELECT ${id}, monitored_site_id, ${run.scanId}, id, baseline_scan_id, ${run.at - 5}, ${run.status},
        ${conclusion}, ${conclusion === "neutral" ? 1 : 0}, ${run.result ?? null},
        ${evaluatedAt}, ${run.at}, ${run.at}
      FROM monitoring_policies WHERE monitored_site_id = ${siteId}`;
    return id;
  });

describe("the session of a monitoring view", () => {
  it.effect("names the kind of each session on the pages that it opens", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const setup = yield* openSetup(ports, "kind-setup.example.com");
      const site = yield* provenSite(ports, "kind-site.example.com");
      const other = yield* provenSite(ports, "kind-other.example.com");
      const saved = yield* act(ports, { action: "save_to_workspace", sessionToken: other.token });
      const workspace = saved.session._tag === "Set" ? saved.session.token : "";
      const unknown = uuidV4Unsafe();
      for (const [token, siteId, tag, sessionValid, sessionKind] of [
        ["", null, "Acquisition", false, "none"],
        ["", unknown, "PrivateAccessRequired", false, "none"],
        [setup, null, "Setup", true, "setup"],
        [setup, unknown, "PrivateAccessRequired", true, "setup"],
        [site.token, null, "Acquisition", true, "site"],
        [site.token, site.siteId, "Site", true, "site"],
        [site.token, unknown, "PrivateAccessRequired", true, "site"],
        [workspace, null, "Workspace", true, "workspace"],
        [workspace, other.siteId, "Site", true, "workspace"],
        [workspace, unknown, "PrivateAccessRequired", true, "workspace"],
      ] as const) {
        const answer = yield* view(token, siteId);
        expect(
          [answer.view._tag, answer.sessionValid, answer.sessionKind],
          `${tag} ${sessionKind}`,
        ).toEqual([tag, sessionValid, sessionKind]);
      }
      // The home page links a site session to its own site.
      expect((yield* view(site.token)).view).toEqual({
        _tag: "Acquisition",
        sessionSiteId: site.siteId,
      });
      // A workspace manages its site with a current ownership, as the session of the site does.
      const inWorkspace = { capability: "manage", workspace: true };
      expect((yield* view(workspace, other.siteId)).view).toMatchObject(inWorkspace);
      expect((yield* view(site.token, site.siteId)).view).toMatchObject({
        capability: "manage",
        workspace: false,
        site: { maskedEmail: "O***@Example.com" },
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the proof on the page of a site", () => {
  it.effect("shows the new proof after a lost ownership until it expires", () =>
    Effect.gen(function* () {
      const owner = yield* ownerPage("new-proof.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'ownership_lost' WHERE id = ${owner.siteId}`;
      yield* owner.run("select_reverification_method", { method: "dns" });
      const instructions = (yield* owner.page).instructions;
      expect(instructions).toMatchObject({
        method: "dns",
        proofUrl: null,
        recordName: "_isagentready.new-proof.example.com",
      });
      expect(instructions?.challenge).toMatch(/^isagentready-domain-verification=/);
      const expiresAt = instructions?.expiresAt ?? 0;
      yield* TestClock.setTime(expiresAt - 1);
      expect((yield* owner.page).instructions).toEqual(instructions);
      yield* TestClock.setTime(expiresAt);
      expect((yield* owner.page).instructions).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the starting point on the page of a site", () => {
  it.effect("offers the completed scans of the site until the owner chooses one", () =>
    Effect.gen(function* () {
      const domain = "choice.example.com";
      const owner = yield* ownerPage(domain);
      expect(yield* owner.page).toMatchObject({ hasPolicy: false, startingPoints: [] });
      yield* scanOf("another.example.com", [["1.1", "pass"]]);
      const scan = yield* scanOf(domain, [
        ["1.1", "pass"],
        ["1.3", "fail"],
        ["5.1", "pass"],
      ]);
      const offered = yield* owner.page;
      expect(offered.activationEstimates).toBeUndefined();
      expect(offered.selectedChecks).toEqual([]);
      expect(offered.startingPoints).toEqual([
        {
          scanId: scan.id,
          completedAt: scan.completed_at,
          score: 80,
          grade: "B",
          stale: false,
          checks: [
            {
              id: "1.1",
              name: "Check 1.1",
              category: "discovery",
              minimumStatus: "pass",
              selected: true,
              eligible: true,
            },
            expect.objectContaining({ id: "1.3", minimumStatus: "fail", eligible: false }),
            // The owner can select this check, but the page does not select it for the owner.
            expect.objectContaining({ id: "5.1", selected: false, eligible: true }),
          ],
        },
      ]);

      // An owner who must verify again cannot choose, so the page offers nothing.
      const sql = yield* SqlClient.SqlClient;
      const setStatus = (status: string) =>
        sql`UPDATE monitored_sites SET status = ${status} WHERE id = ${owner.siteId}`;
      yield* setStatus("ownership_lost");
      expect(yield* owner.page).toMatchObject({ startingPoints: null, baselineScan: null });
      yield* setStatus("verified");

      yield* owner.run("choose_baseline", { scan: scan.id, selected_checks: ["1.1"] });
      expect(yield* owner.page).toMatchObject({ hasPolicy: true, startingPoints: null });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("shows the scan that runs for a starting point, but not a canceled one", () =>
    Effect.gen(function* () {
      const domain = "running.example.com";
      const owner = yield* ownerPage(domain);
      const sql = yield* SqlClient.SqlClient;
      const scan = yield* scanOf(domain, [["1.1", "pass"]]);
      const shown = Effect.map(owner.page, (page) => page.baselineScan);
      expect(yield* shown).toEqual({ scanId: scan.id, state: "completed" });
      yield* sql`UPDATE scans SET status = 'running', completed_at = NULL WHERE id = ${scan.id}`;
      expect(yield* shown).toEqual({ scanId: scan.id, state: "running" });
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE scans SET status = 'failed', completed_at = ${now} WHERE id = ${scan.id}`;
      expect(yield* shown).toEqual({ scanId: scan.id, state: "failed" });
      yield* sql`UPDATE scans SET status = 'canceled' WHERE id = ${scan.id}`;
      expect(yield* shown).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("lists the selected checks with the level that a check must keep", () =>
    Effect.gen(function* () {
      const owner = yield* pageWithBaseline("levels.example.com");
      const page = yield* owner.page;
      expect(Arr.sortBy(byId)(page.selectedChecks)).toEqual([
        { id: "1.1", name: "Check 1.1", level: "pass", status: "pass", stage: "find" },
        { id: "1.3", name: "Check 1.3", level: "partial", status: "partial", stage: "find" },
      ]);
      // A policy of the API can accept a lower level than the starting point has.
      yield* (yield* Monitoring).createPolicy({
        siteId: owner.siteId,
        expectedPolicyVersion: 1,
        requestId: uuidV4Unsafe(),
        methodologyVersion: owner.baseline.methodology_version ?? "",
        profile: "stable_core",
        baselineScanId: owner.baseline.id,
        requiredChecks: [{ id: "1.1", minimum_status: "partial" }],
        exceptions: [],
        event: null,
      });
      expect((yield* owner.page).selectedChecks).toEqual([
        { id: "1.1", name: "Check 1.1", level: "partial", status: "pass", stage: "find" },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the results on the page of a site", () => {
  it.effect("links the newest usable result, then the starting point", () =>
    Effect.gen(function* () {
      const domain = "results.example.com";
      const owner = yield* pageWithBaseline(domain);
      const target = Effect.map(owner.page, (page) => page.result);
      const starting = { scanId: owner.baseline.id, kind: "starting" };
      expect(yield* target).toEqual(starting);

      const scans = yield* Effect.forEach([200_000, 300_000, 400_000], (at) =>
        scanOf(domain, [["1.1", "pass"]], at),
      );
      const [first = "", second = "", third = ""] = Arr.map(scans, (scan) => scan.id);
      const sql = yield* SqlClient.SqlClient;
      const waiting = yield* storeRun(owner.siteId, {
        scanId: first,
        at: 200_000,
        status: "awaiting_scan",
      });
      expect(yield* target).toEqual(starting);
      yield* sql`UPDATE monitoring_runs SET status = 'scan_failed', conclusion = 'error',
        evaluated_at = 200007 WHERE id = ${waiting}`;
      expect(yield* target).toEqual(starting);

      for (const conclusion of ["success", "failure", "neutral"]) {
        yield* sql`UPDATE monitoring_runs SET status = 'evaluated', conclusion = ${conclusion},
          methodology_changed = ${conclusion === "neutral" ? 1 : 0} WHERE id = ${waiting}`;
        expect(yield* target, conclusion).toEqual({ scanId: first, kind: "current" });
      }
      // The latest check did not finish: the page links the result before it.
      const failed = yield* storeRun(owner.siteId, {
        scanId: second,
        at: 300_000,
        status: "scan_failed",
      });
      expect(yield* target).toEqual({ scanId: first, kind: "previous" });
      yield* sql`UPDATE monitoring_runs SET status = 'evaluated' WHERE id = ${failed}`;
      expect(yield* target).toEqual({ scanId: first, kind: "previous" });
      yield* storeRun(owner.siteId, {
        scanId: third,
        at: 400_000,
        status: "evaluated",
        conclusion: "failure",
      });
      expect(yield* target).toEqual({ scanId: third, kind: "current" });

      expect((yield* owner.page).history).toMatchObject([
        {
          status: "evaluated",
          conclusion: "failure",
          scheduledFor: 399_995,
          completedAt: 400_007,
          methodologyChanged: false,
        },
        { status: "evaluated", conclusion: "error", scheduledFor: 299_995, completedAt: 300_007 },
        {
          id: waiting,
          status: "evaluated",
          conclusion: "neutral",
          scheduledFor: 199_995,
          completedAt: 200_007,
          methodologyChanged: true,
        },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("lists the name and the status of each practice of a standards update", () =>
    Effect.gen(function* () {
      const domain = "standards.example.com";
      const owner = yield* pageWithBaseline(domain);
      const update = Effect.map(owner.page, (page) => page.projection.standardsUpdate);
      expect(yield* update).toBeNull();
      yield* storeRun(owner.siteId, {
        scanId: owner.baseline.id,
        at: 200_000,
        status: "evaluated",
        conclusion: "neutral",
        result: `{"standards_update":{"action_required":true,"practices":[
          {"name":"Agent card","status":"fail","why":"not for the page"},
          {"name":"Robots rules","status":"pass"}]}}`,
      });
      expect(yield* update).toEqual({
        actionRequired: true,
        practices: [
          { name: "Agent card", status: "fail" },
          { name: "Robots rules", status: "pass" },
        ],
      });
      expect((yield* owner.page).history[0]?.methodologyChanged).toBe(true);
      const next = yield* scanOf(domain, [["1.1", "pass"]], 300_000);
      yield* storeRun(owner.siteId, {
        scanId: next.id,
        at: 300_000,
        status: "evaluated",
        conclusion: "neutral",
        result: '{"standards_update":{"action_required":false,"practices":[]}}',
      });
      expect(yield* update).toEqual({ actionRequired: false, practices: [] });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names the weekly frequency in the timeline", () =>
    Effect.gen(function* () {
      const owner = yield* pageWithBaseline("weekly.example.com");
      yield* owner.run("activate", { schedule: "weekly" });
      const page = yield* owner.page;
      expect(page.activationEstimates).toBeUndefined();
      const bodies = Arr.map(page.projection.timeline, (item) => item.bodyKey);
      expect(bodies).toContain("future_checks_use_selected_frequency.every_week");
      expect(bodies).not.toContain("future_checks_use_selected_frequency.every_day");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the outcome panel on the page of a site", () => {
  it.effect("closes when the ownership ends, also when the status did not change yet", () =>
    Effect.gen(function* () {
      const owner = yield* ownerPage("panel.example.com");
      const sql = yield* SqlClient.SqlClient;
      const now = yield* Clock.currentTimeMillis;
      const panelAt = (expiresAt: number) =>
        Effect.andThen(
          sql`UPDATE monitored_sites SET ownership_expires_at = ${expiresAt} WHERE id = ${owner.siteId}`,
          Effect.map(owner.page, (page) => page.outcomeImports),
        );
      expect(yield* panelAt(now + 1)).toEqual({ imports: [], supplemental: false });
      expect(yield* panelAt(now)).toBeNull();
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("counts an intervention of the last 90 days as evidence", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const start = 100 * DAY;
      const cases = [
        // The range ends with today, and starts 90 days before tomorrow.
        { name: "tomorrow", occurredAt: start + DAY, policy: true, evidence: false },
        { name: "today", occurredAt: start + DAY - 1, policy: true, evidence: true },
        { name: "first-day", occurredAt: start - 89 * DAY, policy: true, evidence: true },
        { name: "too-old", occurredAt: start - 89 * DAY - 1, policy: true, evidence: false },
        // Without a starting point, the page has nothing to compare the evidence with.
        { name: "no-policy", occurredAt: start, policy: false, evidence: false },
      ];
      for (const { name, occurredAt, policy, evidence } of cases) {
        yield* TestClock.setTime(start);
        const domain = `${name}.example.com`;
        const owner = yield* policy ? pageWithBaseline(domain, start + 1000) : ownerPage(domain);
        yield* sql`INSERT INTO outcome_interventions
            (id, monitored_site_id, request_id, occurred_at, kind, title, inserted_at, updated_at)
          VALUES (${uuidV4Unsafe()}, ${owner.siteId}, ${uuidV4Unsafe()}, ${occurredAt},
            'content_change', 'New page', 1, 1)`;
        expect((yield* owner.page).outcomeImports?.supplemental, name).toBe(evidence);
      }
    }).pipe(Effect.provide(flowLayer)),
  );
});
