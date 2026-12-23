/**
 * The logic of the monitoring pages (view, actions, links) on the domain
 * harness of `packages/monitoring`: a fresh SQLite database and fakes for
 * the mailer, the transport and the DNS resolver. The background work runs
 * at once, so a test can read the e-mail.
 */
import { describe, expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import type {
  ActionAnswer,
  LinkAnswer,
  ProofInstructions,
  ViewAnswer,
} from "@isagentready/monitoring-page/model";
import { Outcomes } from "@isagentready/db/Outcomes";
import { Scanning } from "@isagentready/db/Scanning";
import { packEnvelope } from "@isagentready/outcomes/envelope";
import { completedScan, DAY } from "../../../packages/monitoring/test/fixtures.ts";
import { flowLayer, Harness } from "../../../packages/monitoring/test/support.ts";
import { MonitoringJobs, type Send } from "../src/monitoring/messages.ts";
import {
  Background,
  BaselineScans,
  type ActionInput,
  runAction,
} from "../src/monitoringWeb/actions.ts";
import { consumeAccessLink, migrateLegacyAccess } from "../src/monitoringWeb/links.ts";
import {
  importOutcomes,
  outcomeErrorKey,
  outcomeImportLimits,
} from "../src/monitoringWeb/outcomeImports.ts";
import { RequestQuota } from "../src/http/frame/rateLimit.ts";
import { sessionTokenOf } from "../src/monitoringWeb/routes.ts";
import { buildView, checkStage } from "../src/monitoringWeb/view.ts";

const IP = "203.0.113.9";

const pagePorts = Effect.gen(function* () {
  const jobs = yield* Ref.make<ReadonlyArray<Send>>([]);
  const scans = yield* Ref.make<ReadonlyArray<string>>([]);
  const layer = Layer.mergeAll(
    Layer.succeed(Background, { run: (work) => work }),
    Layer.succeed(MonitoringJobs, {
      send: (sends) => Ref.update(jobs, (list) => [...list, ...sends]),
    }),
    Layer.succeed(BaselineScans, {
      start: (input) => Ref.update(scans, (list) => [...list, input.url]),
    }),
  );
  return { jobs, scans, layer };
});

type Ports = Effect.Success<typeof pagePorts>;

const act = (
  ports: Ports,
  input: Partial<ActionInput> & Pick<ActionInput, "action">,
): Effect.Effect<ActionAnswer, unknown, Layer.Success<typeof flowLayer>> =>
  runAction({
    locale: "en",
    siteId: null,
    fields: {},
    sessionToken: "",
    ip: IP,
    ...input,
  }).pipe(Effect.provide(ports.layer));

const view = (token: string, siteId: string | null = null, newSite = false) =>
  buildView({ sessionToken: token, siteId, newSite });

/** The token of the last e-mail link. */
const lastLinkToken = Effect.gen(function* () {
  const mail = yield* Ref.get((yield* Harness).mail);
  const text = mail.at(-1)?.text ?? "";
  return decodeURIComponent(/[?]token=([^\s&]+)/.exec(text)?.[1] ?? "");
});

const opened = (answer: LinkAnswer): { readonly token: string; readonly redirect: string } =>
  answer._tag === "Opened" ? answer : { token: "", redirect: "" };

/** Requests a setup link and opens it: the setup session token. */
const setupSession = (ports: Ports, domain: string) =>
  Effect.gen(function* () {
    const requested = yield* act(ports, {
      action: "request_setup",
      fields: { url: `https://${domain}`, email: "Owner@Example.com" },
    });
    expect(requested.form?.state).toBe("email_sent");
    const link = yield* consumeAccessLink({ token: yield* lastLinkToken, locale: "en" }).pipe(
      Effect.provide(ports.layer),
    );
    expect(link._tag).toBe("Opened");
    return opened(link).token;
  });

/** The proof instructions of a setup session, or `null` for another view. */
const proofOf = (token: string) =>
  Effect.map(view(token), (answer) =>
    answer.view._tag === "Setup" ? answer.view.instructions : null,
  );

/** The file proof URL answers `body` one time. */
const replyToProof = (instructions: ProofInstructions | null, body: string) =>
  Effect.gen(function* () {
    const harness = yield* Harness;
    yield* Ref.set(
      harness.replies,
      new Map([[instructions?.proofUrl ?? "", [{ status: 200, body }]]]),
    );
  });

/** The expected body of the file proof. */
const challengeOf = (instructions: ProofInstructions | null): string =>
  instructions?.challenge ?? "";

/** The site session token and the site id of a confirmed proof. */
const confirmedSite = (
  checked: ActionAnswer,
): { readonly token: string; readonly siteId: string } => ({
  token: checked.session._tag === "Set" ? checked.session.token : "",
  siteId: Str.split(checked.redirect ?? "", "/").at(-1) ?? "",
});

/** A setup through the file proof: the site session and the site id. */
const verifiedSite = (ports: Ports, domain: string) =>
  Effect.gen(function* () {
    const setupToken = yield* setupSession(ports, domain);
    yield* act(ports, {
      action: "select_proof_method",
      sessionToken: setupToken,
      fields: { method: "file" },
    });
    const instructions = yield* proofOf(setupToken);
    yield* replyToProof(instructions, challengeOf(instructions));
    const checked = yield* act(ports, { action: "check_proof", sessionToken: setupToken });
    expect(checked.session._tag).toBe("Set");
    return { ...confirmedSite(checked), checked };
  });

describe("sessionTokenOf", () => {
  it("reads only the header with the redacted name", () => {
    expect(sessionTokenOf({ "x-monitoring-session-token": "iar_a" })).toBe("iar_a");
    expect(sessionTokenOf({ "x-monitoring-session": "iar_b" })).toBe("");
    expect(sessionTokenOf({ "x-monitoring-session-token": Str.repeat(513)("a") })).toBe("");
    expect(sessionTokenOf({})).toBe("");
  });
});

describe("the monitoring page logic", () => {
  it.effect(
    "shows the same locked view for no session, an unknown session and an unknown site",
    () =>
      Effect.gen(function* () {
        const none: ViewAnswer = yield* view("");
        expect(none.view).toEqual({ _tag: "Acquisition", sessionSiteId: null });
        const unknown = yield* view(
          "iar_session_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
          uuidV4Unsafe(),
        );
        const garbage = yield* view("<script>", "not-a-site");
        expect(unknown.view._tag).toBe("PrivateAccessRequired");
        expect(garbage.view._tag).toBe("PrivateAccessRequired");
        expect(unknown.sessionValid).toBe(false);
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps a pending setup on its entry page and locks each site URL", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* verifiedSite(ports, "existing.example.com");
      const setup = yield* setupSession(ports, "pending.example.com");
      expect((yield* view(setup)).view).toMatchObject({
        _tag: "Setup",
        domain: "pending.example.com",
      });
      for (const id of [owner.siteId, uuidV4Unsafe()]) {
        const answer = yield* view(setup, id);
        expect(answer.view).toEqual({ _tag: "PrivateAccessRequired", siteId: id });
        expect(answer.sessionValid).toBe(true);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("runs a setup from the link to the verified site, and a link works once", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const requested = yield* act(ports, {
        action: "request_setup",
        fields: { url: "https://shop.example.com", email: "Owner@Example.com" },
      });
      expect(requested.form?.maskedEmail).not.toContain("owner@example.com");
      const token = yield* lastLinkToken;
      expect(token).toMatch(/^iar_access_/);
      const [first, second] = yield* Effect.all(
        [
          consumeAccessLink({ token, locale: "en" }).pipe(Effect.provide(ports.layer)),
          consumeAccessLink({ token, locale: "en" }).pipe(Effect.provide(ports.layer)),
        ],
        { concurrency: "unbounded" },
      );
      expect([first._tag, second._tag].sort()).toEqual(["Invalid", "Opened"]);
      const replay = yield* consumeAccessLink({ token, locale: "en" }).pipe(
        Effect.provide(ports.layer),
      );
      expect(replay).toEqual({ _tag: "Invalid" });

      const setupToken = opened(first._tag === "Opened" ? first : second).token;
      expect((yield* view(setupToken)).view).toMatchObject({
        _tag: "Setup",
        domain: "shop.example.com",
      });
      yield* act(ports, {
        action: "select_proof_method",
        sessionToken: setupToken,
        fields: { method: "file" },
      });
      const instructions = yield* proofOf(setupToken);
      expect(instructions?.proofUrl).toBe(
        "https://shop.example.com/.well-known/isagentready-verification.txt",
      );

      // A wrong value fails with its own text and leaves the setup open.
      yield* replyToProof(instructions, "wrong");
      const wrong = yield* act(ports, { action: "check_proof", sessionToken: setupToken });
      expect(wrong.notice).toEqual({ kind: "alert", key: "proof_invalid" });

      yield* replyToProof(instructions, challengeOf(instructions));
      const checked = yield* act(ports, { action: "check_proof", sessionToken: setupToken });
      expect(checked.notice).toEqual({ kind: "status", key: "proof_confirmed" });
      expect(checked.redirect).toMatch(/^\/en\/monitoring\/[0-9a-f-]{36}$/);
      const confirmed = confirmedSite(checked);
      const site = yield* view(confirmed.token, confirmed.siteId);
      expect(site.view).toMatchObject({ _tag: "Site", capability: "manage" });
      // The setup session ended with the proof.
      expect((yield* view(setupToken)).sessionValid).toBe(false);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("estimates the first run for each frequency before activation", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "frequency.example.com";
      const { token, siteId } = yield* verifiedSite(ports, domain);
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 123_456,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* act(ports, {
        sessionToken: token,
        siteId,
        action: "choose_baseline",
        fields: { scan: scan.id, selected_checks: ["1.1"] },
      });
      const answer = yield* view(token, siteId);
      expect(answer.view).toMatchObject({
        _tag: "Site",
        hasPolicy: true,
        site: { schedule: null },
      });
      expect(answer.view).toMatchObject({
        activationEstimates: { daily: 86_523_456, weekly: 604_923_456 },
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("resumes a paused site with the frequency that it had, and wakes its alarm", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "paused.example.com";
      const { token, siteId } = yield* verifiedSite(ports, domain);
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 123_456,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      const run = (action: ActionInput["action"], fields: ActionInput["fields"] = {}) =>
        act(ports, { action, fields, sessionToken: token, siteId });
      const siteNow = Effect.map(view(token, siteId), (answer) =>
        answer.view._tag === "Site" ? answer.view.site : null,
      );
      yield* run("choose_baseline", { scan: scan.id, selected_checks: ["1.1"] });
      yield* run("activate", { schedule: "weekly" });
      expect(yield* siteNow).toMatchObject({ status: "verified", schedule: "weekly" });
      expect((yield* run("pause")).notice).toEqual({ kind: "status", key: "paused" });
      expect(yield* siteNow).toMatchObject({ status: "paused", schedule: null });
      yield* Ref.set(ports.jobs, []);
      expect((yield* run("resume")).notice).toEqual({ kind: "status", key: "resumed" });
      expect(yield* siteNow).toMatchObject({ status: "verified", schedule: "weekly" });
      expect(Arr.map(yield* Ref.get(ports.jobs), (job) => job.message)).toEqual([
        { _tag: "SiteAlarm", siteId },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps one site per session: another site id is the locked view", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const first = yield* verifiedSite(ports, "first.example.com");
      const second = yield* verifiedSite(ports, "second.example.com");
      const foreign = yield* view(first.token, second.siteId);
      expect(foreign.view).toEqual({ _tag: "PrivateAccessRequired", siteId: second.siteId });
      const pause = yield* act(ports, {
        action: "pause",
        sessionToken: first.token,
        siteId: second.siteId,
      });
      expect(pause.notice).toEqual({ kind: "alert", key: "access_not_verified" });
      const other = yield* view(second.token, second.siteId);
      expect(other.view._tag === "Site" ? other.view.site.status : null).toBe("verified");
    }).pipe(Effect.provide(flowLayer)),
  );

  /** A site with a baseline and the weekly frequency, and the actions of its owner. */
  const weeklySite = (domain: string) =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const { token, siteId } = yield* verifiedSite(ports, domain);
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 123_456,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      const run = (action: ActionInput["action"], fields: ActionInput["fields"] = {}) =>
        act(ports, { action, fields, sessionToken: token, siteId });
      yield* run("choose_baseline", { scan: scan.id, selected_checks: ["1.1"] });
      yield* run("activate", { schedule: "weekly" });
      return { run, siteId, view: view(token, siteId) };
    });

  it.effect("resumes with the weekly frequency after many newer events of other kinds", () =>
    Effect.gen(function* () {
      const site = yield* weeklySite("eventful.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
        INSERT INTO monitoring_events
          (id, monitored_site_id, kind, event_key, data, occurred_at, inserted_at)
        SELECT 'event-' || i, ${site.siteId}, 'alerts_updated', 'alerts-' || i, '{}',
          (SELECT max(occurred_at) FROM monitoring_events) + i, 1 FROM n`;
      yield* site.run("pause");
      expect((yield* site.run("resume")).notice).toEqual({ kind: "status", key: "resumed" });
      expect((yield* site.view).view).toMatchObject({
        _tag: "Site",
        site: { status: "verified", schedule: "weekly" },
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("resumes with the frequency that the owner chose after a lost ownership", () =>
    Effect.gen(function* () {
      const site = yield* weeklySite("regained.example.com");
      const sql = yield* SqlClient.SqlClient;
      // A lost ownership removes the frequency. The new proof keeps the baseline.
      yield* sql`UPDATE monitored_sites SET schedule = NULL, next_run_at = NULL
        WHERE id = ${site.siteId}`;
      yield* TestClock.adjust("1 minute");
      yield* site.run("activate", { schedule: "daily" });
      yield* site.run("pause");
      expect((yield* site.run("resume")).notice).toEqual({ kind: "status", key: "resumed" });
      expect((yield* site.view).view).toMatchObject({
        _tag: "Site",
        site: { status: "verified", schedule: "daily" },
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps access after a lost ownership and blocks each manage action", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const harness = yield* Harness;
      const site = yield* verifiedSite(ports, "lost.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'ownership_lost', ownership_expires_at = 1 WHERE id = ${site.siteId}`;
      yield* Ref.set(harness.mail, []);
      const lost = yield* view(site.token, site.siteId);
      expect(lost.view).toMatchObject({ _tag: "Site", capability: "reverify" });
      for (const action of [
        "pause",
        "resume",
        "update_schedule",
        "activate",
        "choose_baseline",
        "start_baseline_scan",
        "start_fresh_baseline_scan",
        "request_email_change",
        "request_sensitive_confirmation",
        "remove_monitoring",
        "check_site_verification",
      ] as const) {
        const answer = yield* act(ports, {
          action,
          sessionToken: site.token,
          siteId: site.siteId,
          fields: { schedule: "weekly", email: "new-owner@example.com" },
        });
        expect(answer.notice?.kind, action).toBe("alert");
      }
      expect(yield* Ref.get(ports.scans)).toEqual([]);
      expect(yield* Ref.get(harness.mail)).toEqual([]);
      expect(yield* Ref.get(ports.jobs)).toEqual([]);
      const after = yield* view(site.token, site.siteId);
      expect(after.view._tag === "Site" ? after.view.site.status : null).toBe("ownership_lost");
      // Method selection and recheck stay open to the owner.
      const method = yield* act(ports, {
        action: "select_reverification_method",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { method: "dns" },
      });
      expect(method.notice).toEqual({ kind: "status", key: "verification_method_ready" });
      const recheck = yield* act(ports, {
        action: "reverify_ownership",
        sessionToken: site.token,
        siteId: site.siteId,
      });
      expect(recheck.notice).toEqual({ kind: "status", key: "verification_checking" });
      expect(Arr.map(yield* Ref.get(ports.jobs), (job) => job.message)).toEqual([
        { _tag: "Recheck", siteId: site.siteId, attempt: 1 },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("answers a workspace request the same for a known and an unknown address", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const harness = yield* Harness;
      const known = yield* verifiedSite(ports, "known.example.com");
      yield* act(ports, { action: "save_to_workspace", sessionToken: known.token });
      yield* Ref.set(harness.mail, []);
      yield* TestClock.adjust(DAY);
      const knownAnswer = yield* act(ports, {
        action: "request_workspace",
        fields: { email: "owner@example.com" },
        ip: "198.51.100.1",
      });
      const unknownAnswer = yield* act(ports, {
        action: "request_workspace",
        fields: { email: "nobody@example.com" },
        ip: "198.51.100.2",
      });
      expect(unknownAnswer.notice).toEqual(knownAnswer.notice);
      expect(unknownAnswer.form?.state).toEqual(knownAnswer.form?.state);
      expect(Arr.map(yield* Ref.get(harness.mail), (mail) => Str.toLowerCase(mail.to))).toEqual([
        "owner@example.com",
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("lists the sites of a workspace with the state and the last result of each", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "listed.example.com";
      const foreign = yield* verifiedSite(ports, "foreign.example.com");
      const site = yield* verifiedSite(ports, domain);
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 123_456,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* act(ports, {
        action: "choose_baseline",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { scan: scan.id, selected_checks: ["1.1"] },
      });
      const saved = yield* act(ports, { action: "save_to_workspace", sessionToken: site.token });
      expect(saved.notice).toEqual({ kind: "status", key: "saved_to_workspace" });
      const token = saved.session._tag === "Set" ? saved.session.token : "";
      const listed = Effect.map(view(token), (answer) =>
        answer.view._tag === "Workspace" ? answer.view.sites : [],
      );
      expect(yield* listed).toEqual([
        {
          id: site.siteId,
          domain,
          status: "setting_up",
          latestResult: "not_available_yet",
          latestResultAt: null,
          nextCheckAt: null,
        },
      ]);

      const sql = yield* SqlClient.SqlClient;
      const latestRun = uuidV4Unsafe();
      const older = yield* completedScan(website, {
        at: 100_000,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      // The older run failed. The list shows the latest run only.
      for (const [id, scanId, at, status] of [
        [latestRun, scan.id, 5, "awaiting_scan"],
        [uuidV4Unsafe(), older.id, 4, "scan_failed"],
      ] as const) {
        yield* sql`INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id,
            baseline_scan_id, scheduled_for, status, inserted_at, updated_at)
          SELECT ${id}, monitored_site_id, ${scanId}, id, ${scan.id}, ${at}, ${status}, ${at}, ${at}
          FROM monitoring_policies WHERE monitored_site_id = ${site.siteId}`;
      }
      for (const [status, conclusion, changed, latestResult] of [
        ["awaiting_scan", null, 0, "in_progress"],
        ["scan_failed", null, 0, "failed"],
        ["evaluated", "success", 0, "on_track"],
        ["evaluated", "failure", 0, "needs_attention"],
        ["evaluated", "neutral", 0, "no_change"],
        ["evaluated", "error", 0, "failed"],
        ["evaluated", "failure", 1, "review_needed"],
      ] as const) {
        const evaluatedAt = status === "evaluated" ? 9 : null;
        yield* sql`UPDATE monitoring_runs SET status = ${status}, conclusion = ${conclusion},
          methodology_changed = ${changed}, evaluated_at = ${evaluatedAt} WHERE id = ${latestRun}`;
        expect(yield* listed, `${status} ${conclusion}`).toMatchObject([
          { latestResult, latestResultAt: evaluatedAt ?? 5 },
        ]);
      }
      for (const [status, schedule, shown] of [
        ["verified", "daily", "active"],
        ["paused", "daily", "paused"],
        ["ownership_lost", null, "needs_confirmation"],
      ] as const) {
        yield* sql`UPDATE monitored_sites SET status = ${status}, schedule = ${schedule}
          WHERE id = ${site.siteId}`;
        expect(yield* listed, status).toMatchObject([{ status: shown }]);
      }

      expect((yield* view(token, null, true)).view).toEqual({ _tag: "WorkspaceNewSite" });
      expect((yield* view(token, site.siteId)).view).toMatchObject({
        _tag: "Site",
        capability: "reverify",
      });
      expect((yield* view(token, foreign.siteId)).view).toEqual({
        _tag: "PrivateAccessRequired",
        siteId: foreign.siteId,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("asks for a confirmation in the workspace list when an ownership expired", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "expired-list.example.com";
      const site = yield* verifiedSite(ports, domain);
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 123_456,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* act(ports, {
        action: "choose_baseline",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { scan: scan.id, selected_checks: ["1.1"] },
      });
      const saved = yield* act(ports, { action: "save_to_workspace", sessionToken: site.token });
      const token = saved.session._tag === "Set" ? saved.session.token : "";
      const sql = yield* SqlClient.SqlClient;
      const now = yield* Clock.currentTimeMillis;
      const next = now + DAY;
      const active = { status: "active", nextCheckAt: next };
      const paused = { status: "paused", nextCheckAt: null };
      const expired = { status: "needs_confirmation", nextCheckAt: null };
      for (const [status, schedule, nextRunAt, expiresAt, shown, displayState] of [
        ["verified", "daily", next, now + 1, active, "first_check_pending"],
        ["verified", "daily", next, now, expired, "ownership_lost"],
        ["paused", null, null, now + 1, paused, "paused"],
        ["paused", null, null, now, expired, "ownership_lost"],
      ] as const) {
        yield* sql`UPDATE monitored_sites SET status = ${status}, schedule = ${schedule},
          next_run_at = ${nextRunAt}, ownership_expires_at = ${expiresAt} WHERE id = ${site.siteId}`;
        const list = yield* view(token);
        expect(list.view, `${status} ${expiresAt}`).toMatchObject({
          _tag: "Workspace",
          sites: [shown],
        });
        // The page of the site tells the same.
        const page = yield* view(token, site.siteId);
        expect(page.view, `${status} ${expiresAt}`).toMatchObject({
          capability: displayState === "ownership_lost" ? "reverify" : "manage",
          projection: { displayState, nextCheckAt: shown.nextCheckAt },
        });
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the link of an e-mail change to the new address, after a fresh sign-in", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const harness = yield* Harness;
      const site = yield* verifiedSite(ports, "change.example.com");
      const change = (email: string, { siteId, token } = site) =>
        Effect.gen(function* () {
          yield* Ref.set(harness.mail, []);
          const answer = yield* act(ports, {
            action: "request_email_change",
            sessionToken: token,
            siteId,
            fields: { email },
          });
          const mail = yield* Ref.get(harness.mail);
          return { answer, to: Arr.map(mail, (entry) => Str.toLowerCase(entry.to)) };
        });
      const invalid = yield* change("not an address");
      expect(invalid.answer.form).toMatchObject({
        name: "email_change",
        errors: { email: "field_invalid_email" },
        values: { email: "not an address" },
      });
      expect(invalid.to).toEqual([]);

      const sent = { kind: "status", key: "confirmation_sent" };
      const fresh = yield* change("new-owner@example.com");
      expect(fresh.answer.notice).toEqual(sent);
      expect(fresh.to).toEqual(["new-owner@example.com"]);
      // The link of the mail opens the access with the new address.
      const link = yield* consumeAccessLink({ token: yield* lastLinkToken, locale: "en" }).pipe(
        Effect.provide(ports.layer),
      );
      expect(link._tag).toBe("Opened");
      const sql = yield* SqlClient.SqlClient;
      expect(
        yield* sql`SELECT access_email FROM monitored_sites WHERE id = ${site.siteId}`,
      ).toEqual([{ access_email: "new-owner@example.com" }]);

      // An old session first proves the current address: the new address gets no link.
      const later = yield* verifiedSite(ports, "later.example.com");
      yield* TestClock.adjust(DAY);
      const old = yield* change("new-owner@example.com", later);
      expect(old.answer.notice).toEqual(sent);
      expect(old.to).toEqual(["owner@example.com"]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("asks for a fresh sign-in before a workspace save, and keeps the session", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const harness = yield* Harness;
      const site = yield* verifiedSite(ports, "stale-save.example.com");
      const save = (token: string) =>
        act(ports, { action: "save_to_workspace", sessionToken: token });
      yield* TestClock.adjust("16 minutes");
      yield* Ref.set(harness.mail, []);
      expect(yield* save(site.token)).toEqual({
        redirect: `/en/monitoring/${site.siteId}`,
        notice: { kind: "status", key: "confirmation_sent" },
        session: { _tag: "Keep" },
        form: null,
      });
      const mail = yield* Ref.get(harness.mail);
      expect(Arr.map(mail, (entry) => Str.toLowerCase(entry.to))).toEqual(["owner@example.com"]);
      expect((yield* view(site.token, site.siteId)).view._tag).toBe("Site");
      // The link of the mail gives the fresh sign-in that the save needs.
      const link = yield* consumeAccessLink({ token: yield* lastLinkToken, locale: "en" }).pipe(
        Effect.provide(ports.layer),
      );
      const saved = yield* save(opened(link).token);
      expect(saved.notice).toEqual({ kind: "status", key: "saved_to_workspace" });
      expect(saved.session._tag).toBe("Set");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps a session that a workspace save does not apply to", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const save = (token: string) =>
        act(ports, { action: "save_to_workspace", sessionToken: token });
      const setup = yield* setupSession(ports, "setup-save.example.com");
      expect((yield* save(setup)).session).toEqual({ _tag: "Keep" });

      const lost = yield* verifiedSite(ports, "lost-save.example.com");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'ownership_lost' WHERE id = ${lost.siteId}`;
      expect(yield* save(lost.token)).toMatchObject({
        redirect: `/en/monitoring/${lost.siteId}`,
        notice: { kind: "alert", key: "access_not_verified" },
        session: { _tag: "Keep" },
      });

      // A second save from an old page finds the workspace session of the first one.
      const site = yield* verifiedSite(ports, "twice-save.example.com");
      const saved = yield* save(site.token);
      const workspace = saved.session._tag === "Set" ? saved.session.token : "";
      expect(yield* save(workspace)).toMatchObject({
        redirect: "/en/monitoring",
        session: { _tag: "Keep" },
      });
      // A double click posts the old session again. The browser has the new cookie by then.
      expect(yield* save(site.token)).toMatchObject({
        redirect: "/en/monitoring",
        session: { _tag: "Keep" },
      });
      expect((yield* view(workspace)).view._tag).toBe("Workspace");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("ends a session on log out, and the cookie then opens nothing", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const site = yield* verifiedSite(ports, "logout.example.com");
      const out = yield* act(ports, { action: "logout", sessionToken: site.token });
      expect(out.session).toEqual({ _tag: "Clear" });
      const after = yield* view(site.token, site.siteId);
      expect(after.view._tag).toBe("PrivateAccessRequired");
      expect(after.sessionValid).toBe(false);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("answers the legacy form the same for a wrong token and an unknown site", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const harness = yield* Harness;
      const run = (siteId: string, managementToken: string, email: string) =>
        migrateLegacyAccess({ siteId, managementToken, email, locale: "en", ip: IP }).pipe(
          Effect.provide(ports.layer),
        );
      expect(yield* run(uuidV4Unsafe(), "iar_mon_wrong", "owner@example.com")).toEqual({
        _tag: "Accepted",
      });
      expect(yield* run("x", "", "not an address")).toEqual({ _tag: "InvalidEmail" });
      expect(yield* Ref.get(harness.mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("resolves the frequency variant for schedule_updated timeline events", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "freq.example.com";
      const site = yield* verifiedSite(ports, domain);
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 1000,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* act(ports, {
        action: "choose_baseline",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { scan: scan.id, selected_checks: ["1.1"] },
      });
      yield* act(ports, {
        action: "activate",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { schedule: "daily" },
      });
      const shown = yield* view(site.token, site.siteId);
      expect(shown.view._tag).toBe("Site");
      if (shown.view._tag !== "Site") {
        return;
      }
      const scheduleEvent = Option.getOrUndefined(
        Arr.findFirst(
          shown.view.projection.timeline,
          (item) => item.titleKey === "check_frequency_changed",
        ),
      );
      expect(scheduleEvent?.bodyKey).toBe("future_checks_use_selected_frequency.every_day");
    }).pipe(Effect.provide(flowLayer)),
  );

  it("gives each selected check the 2027-01 journey step of its checkpoint", () => {
    expect(checkStage("1.1")).toBe("find");
    expect(checkStage("1.13")).toBe("find");
    expect(checkStage("ia.soft-404")).toBe("find");
    expect(checkStage("3.1")).toBe("read");
    expect(checkStage("3.14")).toBe("act");
    expect(checkStage("ia.aria-hidden")).toBe("act");
    expect(checkStage("no-such-checkpoint")).toBeNull();
  });
});

/** The hourly counters of `RequestQuota`, in memory. */
const memoryQuota = (counts: Map<string, number>) =>
  Layer.succeed(RequestQuota, {
    hit: (key, limit) =>
      Effect.sync(() => {
        const used = (counts.get(key) ?? 0) + 1;
        counts.set(key, used);
        return used > limit
          ? { _tag: "Denied" as const, retryAfterSeconds: 60 }
          : { _tag: "Allowed" as const, remaining: limit - used, resetSeconds: 60 };
      }),
  });

const encoder = new TextEncoder();

/** The IARSC1 envelope of a Search Console export of one day. */
const searchConsoleBody = packEnvelope(
  encoder.encode("Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n"),
  encoder.encode("Filter,Value\nSearch type,Web\n"),
);

/** One import post of the web Worker. */
const importPost = (
  input: {
    readonly token: string;
    readonly siteId: string;
    readonly kind: "search_console" | "crawler_log";
    readonly body: Uint8Array;
    /** `false`: the request declares no size. */
    readonly declare?: boolean;
  },
  counts = new Map<string, number>(),
) =>
  importOutcomes({
    sessionToken: input.token,
    siteId: input.siteId,
    locale: "nl",
    kind: input.kind,
    ip: IP,
    checkOnly: false,
    request: HttpServerRequest.fromWeb(
      new Request("https://api.internal/internal/web/monitoring/outcome-import", {
        method: "POST",
        headers: {
          "content-type": "application/octet-stream",
          ...(input.declare === false ? {} : { "content-length": String(input.body.length) }),
        },
        body: Uint8Array.from(input.body),
      }),
    ),
  }).pipe(Effect.provide(Layer.merge(memoryQuota(counts), SecureRandom.layerWebCrypto)));

const outcomeImportsOf = (answer: ViewAnswer) =>
  answer.view._tag === "Site" ? answer.view.outcomeImports : undefined;

describe("the outcome imports of the monitoring settings", () => {
  it.effect("imports, lists and deletes a Search Console export of a verified site", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const site = yield* verifiedSite(ports, "outcomes.example.com");
      expect(outcomeImportsOf(yield* view(site.token, site.siteId))).toEqual({
        imports: [],
        supplemental: false,
      });
      const panel = `/nl/monitoring/${site.siteId}?tab=settings#outcome-imports`;
      const imported = yield* importPost({
        token: site.token,
        siteId: site.siteId,
        kind: "search_console",
        body: searchConsoleBody,
      });
      expect(imported.redirect).toBe(panel);
      expect(imported.notice).toEqual({ kind: "status", key: "outcome_imported_search_console" });
      const listed = outcomeImportsOf(yield* view(site.token, site.siteId));
      // Phoenix shows no supplemental evidence for a site without a policy.
      expect(listed?.supplemental).toBe(false);
      expect(listed?.imports).toEqual([
        expect.objectContaining({
          sourceType: "search_console",
          dateFrom: "2026-07-01",
          dateTo: "2026-07-01",
          acceptedRows: 1,
          rejectedRows: 0,
        }),
      ]);
      const deleted = yield* act(ports, {
        action: "delete_outcome_import",
        locale: "nl",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { batch_id: listed?.imports[0]?.id ?? "" },
      });
      expect(deleted.redirect).toBe(panel);
      expect(deleted.notice).toEqual({ kind: "status", key: "outcome_import_deleted" });
      expect(outcomeImportsOf(yield* view(site.token, site.siteId))?.imports).toEqual([]);
      const again = yield* act(ports, {
        action: "delete_outcome_import",
        locale: "nl",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { batch_id: listed?.imports[0]?.id ?? "" },
      });
      expect(again.notice).toEqual({ kind: "alert", key: "outcome_error_failed" });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("answers each refused import with the message of Phoenix", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const site = yield* verifiedSite(ports, "refused-outcomes.example.com");
      const post = (kind: "search_console" | "crawler_log", body: Uint8Array) =>
        Effect.map(
          importPost({ token: site.token, siteId: site.siteId, kind, body }),
          (answer) => answer.notice?.key,
        );
      expect(yield* post("search_console", encoder.encode("not an envelope"))).toBe(
        "outcome_error_failed",
      );
      const otherHeader = packEnvelope(
        encoder.encode("Day,Clicks\n2026-07-01,2\n"),
        encoder.encode("Filter,Value\nSearch type,Web\n"),
      );
      expect(yield* post("search_console", otherHeader)).toBe("outcome_error_invalid_header");
      // No official crawler source snapshot exists in a fresh database.
      expect(yield* post("crawler_log", encoder.encode("timestamp,ip\n"))).toBe(
        "outcome_error_crawler_sources",
      );
      const tooLarge = new Uint8Array(outcomeImportLimits.search_console + 1);
      expect(yield* post("search_console", tooLarge)).toBe("outcome_error_file_too_large");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("limits the imports per client address and per site, as Phoenix", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const site = yield* verifiedSite(ports, "limited-outcomes.example.com");
      const counts = new Map([[`outcome-import-site:${site.siteId}`, 10]]);
      const limited = yield* importPost(
        { token: site.token, siteId: site.siteId, kind: "search_console", body: searchConsoleBody },
        counts,
      );
      expect(limited.notice).toEqual({ kind: "alert", key: "outcome_error_rate_limited" });
      expect(outcomeImportsOf(yield* view(site.token, site.siteId))?.imports).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("locks the import and hides the panel without a current, verified ownership", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const site = yield* verifiedSite(ports, "locked-outcomes.example.com");
      const locked = { kind: "alert", key: "access_not_verified" };
      const anonymous = yield* importPost({
        token: "",
        siteId: site.siteId,
        kind: "search_console",
        body: searchConsoleBody,
      });
      expect(anonymous.notice).toEqual(locked);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.siteId}`;
      expect(outcomeImportsOf(yield* view(site.token, site.siteId))).toBeNull();
      const paused = yield* importPost({
        token: site.token,
        siteId: site.siteId,
        kind: "search_console",
        body: searchConsoleBody,
      });
      expect(paused.notice).toEqual(locked);
      const removed = yield* act(ports, {
        action: "delete_outcome_import",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { batch_id: uuidV4Unsafe() },
      });
      expect(removed.notice).toEqual(locked);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("imports a crawler log with its declared size, and refuses one without a size", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const site = yield* verifiedSite(ports, "crawler-outcomes.example.com");
      const now = yield* Clock.currentTimeMillis;
      yield* (yield* Outcomes).insertCrawlerSourceSet([
        {
          registryVersion: "2026-08-13",
          provider: "openai",
          crawlerIdentity: "oai_searchbot",
          sourceUrl: "https://openai.com/searchbot.json",
          providerCreationTime: now - DAY,
          fetchedAt: now,
          etag: null,
          contentSha256: new Uint8Array(32),
          cidrs: ["20.10.20.0/24"],
        },
      ]);
      const day = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(now));
      const log = encoder.encode(
        "occurred_at,client_ip,method,host,path,status,user_agent,referer\n" +
          `${day}T00:00:00Z,20.10.20.30,GET,crawler-outcomes.example.com,/,200,OAI-SearchBot/1.0,\n`,
      );
      const post = (declare: boolean) =>
        importPost({
          token: site.token,
          siteId: site.siteId,
          kind: "crawler_log",
          body: log,
          declare,
        });
      expect((yield* post(false)).notice?.key).toBe("outcome_error_invalid_file");
      expect((yield* post(true)).notice).toEqual({
        kind: "status",
        key: "outcome_imported_crawler_log",
      });
      const listed = outcomeImportsOf(yield* view(site.token, site.siteId));
      expect(listed?.imports).toEqual([
        expect.objectContaining({ sourceType: "crawler_log", acceptedRows: 1 }),
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("checks access without the body, and counts evidence of the last 90 days only", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "evidence-outcomes.example.com";
      const site = yield* verifiedSite(ports, domain);
      const check = (token: string) =>
        importOutcomes({
          sessionToken: token,
          siteId: site.siteId,
          locale: "en",
          kind: "crawler_log",
          ip: IP,
          request: HttpServerRequest.fromWeb(
            new Request("https://api.internal/", { method: "POST" }),
          ),
          checkOnly: true,
        }).pipe(Effect.provide(Layer.merge(memoryQuota(new Map()), SecureRandom.layerWebCrypto)));
      expect(yield* check(site.token)).toEqual({
        redirect: null,
        notice: null,
        session: { _tag: "Keep" },
        form: null,
      });
      expect((yield* check("")).notice).toEqual({ kind: "alert", key: "access_not_verified" });
      // A policy, as the dashboard of Phoenix has.
      const website = yield* (yield* Scanning).findOrCreateWebsite({
        domain,
        url: `https://${domain}`,
      });
      const scan = yield* completedScan(website, {
        at: 1000,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* act(ports, {
        action: "choose_baseline",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { scan: scan.id, selected_checks: ["1.1"] },
      });
      yield* act(ports, {
        action: "activate",
        sessionToken: site.token,
        siteId: site.siteId,
        fields: { schedule: "daily" },
      });
      const now = yield* Clock.currentTimeMillis;
      const envelopeOf = (millis: number) =>
        packEnvelope(
          encoder.encode(
            `Date,Clicks,Impressions,CTR,Position\n${DateTime.formatIsoDateUtc(DateTime.makeUnsafe(millis))},2,10,20%,3.5\n`,
          ),
          encoder.encode("Filter,Value\nSearch type,Web\n"),
        );
      const importDay = (millis: number) =>
        importPost({
          token: site.token,
          siteId: site.siteId,
          kind: "search_console",
          body: envelopeOf(millis),
        });
      expect((yield* importDay(now - 200 * DAY)).notice?.key).toBe(
        "outcome_imported_search_console",
      );
      expect(outcomeImportsOf(yield* view(site.token, site.siteId))?.supplemental).toBe(false);
      expect((yield* importDay(now - DAY)).notice?.key).toBe("outcome_imported_search_console");
      expect(outcomeImportsOf(yield* view(site.token, site.siteId))?.supplemental).toBe(true);
    }).pipe(Effect.provide(flowLayer)),
  );

  it("maps each refusal of the importer to the copy key of `outcome_error_key/1`", () => {
    expect(outcomeErrorKey("date_span_too_large")).toBe("outcome_error_too_much_data");
    expect(outcomeErrorKey("host_mismatch")).toBe("outcome_error_other_site");
    expect(outcomeErrorKey("query_filter_not_allowed")).toBe("outcome_error_filters");
    expect(outcomeErrorKey("malformed_csv")).toBe("outcome_error_invalid_file");
    expect(outcomeErrorKey("invalid_time")).toBe("outcome_error_failed");
  });
});
