/**
 * The form posts and the e-mail links of the monitoring pages: the answers to
 * an owner when a rule refuses the request or a port does not work, and the
 * state after each answer.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { sessionActor } from "@isagentready/monitoring/Access";
import {
  createChannel,
  deliverChannelEmail,
  requestRecovery,
} from "@isagentready/monitoring/Channels";
import { type DnsAnswer, DnsLookupFailed } from "@isagentready/monitoring/DnsOwnership";
import { lastLink, sessionId } from "../../../packages/monitoring/test/access-helpers.ts";
import { DAY } from "../../../packages/monitoring/test/fixtures.ts";
import { flowLayer, Harness } from "../../../packages/monitoring/test/support.ts";
import type { ActionInput } from "../src/monitoringWeb/actions.ts";
import {
  confirmEmailChannel,
  consumeAccessLink,
  migrateLegacyAccess,
  useRecoveryLink,
} from "../src/monitoringWeb/links.ts";
import {
  act,
  challengeOf,
  confirmedSite,
  IP,
  lastLinkToken,
  opened,
  pagePorts,
  type Ports,
  proofOf,
  replyToProof,
  scanOf,
  openSetup,
  provenSite,
  view,
} from "./support/monitoringWeb.ts";

const alert = (key: string) => ({ kind: "alert", key });
const status = (key: string) => ({ kind: "status", key });

/** The addresses of the e-mails since the last call. */
const sentTo = Effect.gen(function* () {
  const mail = yield* Ref.getAndSet((yield* Harness).mail, []);
  return Arr.map(mail, (entry) => Str.toLowerCase(entry.to));
});

const siteRow = (siteId: string) =>
  Effect.flatMap(Effect.service(Monitoring), (monitoring) =>
    Effect.map(monitoring.getSite(siteId), Option.getOrNull),
  );

/** A verified site, and the form posts of its owner. */
const ownerOf = (ports: Ports, domain: string) =>
  Effect.gen(function* () {
    const site = yield* provenSite(ports, domain);
    yield* sentTo;
    const run = (action: ActionInput["action"], fields: ActionInput["fields"] = {}) =>
      act(ports, { action, fields, sessionToken: site.token, siteId: site.siteId });
    return { ...site, run, path: `/en/monitoring/${site.siteId}` };
  });

const openLink = (ports: Ports, locale: "en" | "nl" = "en") =>
  Effect.flatMap(lastLinkToken, (token) =>
    consumeAccessLink({ token, locale }).pipe(Effect.provide(ports.layer)),
  );

describe("the link requests of the monitoring pages", () => {
  it.effect("sends no e-mail above the rate limit, and keeps the values of the form", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const fields = { url: "https://limited.example.com", email: "owner@example.com" };
      yield* Ref.set(ports.faults, new Set(["rate_limit" as const]));
      for (const [action, name] of [
        ["request_setup", "setup"],
        ["request_recovery", "recovery"],
      ] as const) {
        const refused = yield* act(ports, { action, fields });
        expect(refused.notice).toEqual(alert("rate_limited_request"));
        expect(refused.form).toEqual({
          name,
          state: "rate_limited",
          errors: {},
          values: fields,
          maskedEmail: null,
        });
      }
      const workspace = yield* act(ports, { action: "request_workspace", fields });
      expect(workspace.notice?.key).toBe("rate_limited_request");
      expect(workspace.form).toMatchObject({ errors: {}, values: { email: fields.email } });
      expect(yield* sentTo).toEqual([]);

      // Below the limit, the same forms go on, without an alert.
      yield* Ref.set(ports.faults, new Set());
      const sent = yield* act(ports, { action: "request_setup", fields });
      expect(sent.notice).toBeNull();
      expect(sent.form).toMatchObject({ state: "email_sent", maskedEmail: "o***@example.com" });
      expect(yield* sentTo).toEqual(["owner@example.com"]);
      const accepted = yield* act(ports, { action: "request_workspace", fields });
      expect(accepted.notice).toEqual(status("workspace_access_accepted"));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names the field that is not valid, and shows no masked address", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const url = "https://fields.example.com";
      const post = (action: ActionInput["action"], fields: ActionInput["fields"]) =>
        Effect.map(act(ports, { action, fields }), (answer) => ({
          errors: answer.form?.errors,
          masked: answer.form?.maskedEmail,
          notice: answer.notice,
        }));
      const badEmail = { errors: { email: "field_invalid_email" }, masked: null, notice: null };
      expect(yield* post("request_setup", { url, email: "nobody" })).toEqual(badEmail);
      expect(yield* post("request_recovery", { url })).toEqual(badEmail);
      expect(yield* post("request_workspace", { email: "nobody" })).toEqual(badEmail);
      expect(yield* post("request_setup", { url: "nothing", email: "a@example.com" })).toEqual({
        errors: { url: "field_invalid_url" },
        masked: null,
        notice: null,
      });
      expect(yield* sentTo).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("recovers a site for another address, and warns the address that it had", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const domain = "recovered.example.com";
      const site = yield* provenSite(ports, domain);
      // A new site has no earlier address: only the setup link went out.
      expect(yield* sentTo).toEqual(["owner@example.com"]);
      const fields = { url: `https://${domain}`, email: "next@example.com" };
      // The setup form does not tell that the site has another owner, and sends nothing.
      expect((yield* act(ports, { action: "request_setup", fields })).form?.state).toBe(
        "email_sent",
      );
      expect(yield* sentTo).toEqual([]);
      yield* act(ports, { action: "request_recovery", fields });
      const link = opened(yield* openLink(ports));
      expect(link.redirect).toBe("/en/monitoring");
      expect(yield* sentTo).toEqual(["next@example.com"]);
      const run = (action: ActionInput["action"], posted: ActionInput["fields"] = {}) =>
        act(ports, { action, fields: posted, sessionToken: link.token });
      yield* run("select_proof_method", { method: "file" });
      const instructions = yield* proofOf(link.token);
      yield* replyToProof(instructions, challengeOf(instructions));
      const checked = yield* run("check_proof");
      expect(confirmedSite(checked).siteId).toBe(site.siteId);
      expect(yield* sentTo).toEqual(["owner@example.com"]);
      expect((yield* siteRow(site.siteId))?.access_email).toBe("next@example.com");
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the setup of a monitoring site", () => {
  it.effect("cancels only a setup, and ends its session", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const setup = yield* openSetup(ports, "cancelled.example.com");
      const cancel = (sessionToken: string) => act(ports, { action: "cancel_setup", sessionToken });
      expect(yield* cancel(setup)).toMatchObject({
        redirect: "/en/monitoring",
        notice: null,
        session: { _tag: "Clear" },
      });
      expect((yield* view(setup)).sessionValid).toBe(false);
      const refused = { notice: alert("private_setup_error"), session: { _tag: "Keep" } };
      expect(yield* cancel("")).toMatchObject(refused);
      const site = yield* provenSite(ports, "not-a-setup.example.com");
      expect(yield* cancel(site.token)).toMatchObject(refused);
      expect((yield* view(site.token, site.siteId)).view._tag).toBe("Site");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("tells a change of the proof method, and refuses an unknown method", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const token = yield* openSetup(ports, "methods.example.com");
      const select = (method: string) =>
        Effect.map(
          act(ports, { action: "select_proof_method", sessionToken: token, fields: { method } }),
          (answer) => answer.notice,
        );
      expect(yield* proofOf(token)).toBeNull();
      expect(yield* select("carrier-pigeon")).toEqual(alert("private_setup_error"));
      expect(yield* proofOf(token)).toBeNull();
      expect(yield* select("file")).toBeNull();
      const file = yield* proofOf(token);
      expect(yield* select("file")).toBeNull();
      expect(yield* proofOf(token)).toEqual(file);
      expect(yield* select("dns")).toEqual(status("method_switched"));
      expect(yield* proofOf(token)).toMatchObject({
        method: "dns",
        proofUrl: null,
        recordName: "_isagentready.methods.example.com",
      });
      expect(file).toMatchObject({ method: "file", recordName: null });
      expect(challengeOf(yield* proofOf(token))).not.toBe(challengeOf(file));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("tells why a proof failed, and leaves the setup open", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const harness = yield* Harness;
      const domain = "reasons.example.com";
      const token = yield* openSetup(ports, domain);
      const select = (method: "file" | "dns") =>
        Effect.andThen(
          act(ports, { action: "select_proof_method", sessionToken: token, fields: { method } }),
          proofOf(token),
        );
      const check = Effect.map(
        act(ports, { action: "check_proof", sessionToken: token }),
        (answer) => {
          expect(answer.redirect).toBe("/en/monitoring");
          expect(answer.session).toEqual({ _tag: "Keep" });
          return answer.notice;
        },
      );
      const url = (yield* select("file"))?.proofUrl ?? "";
      for (const [reply, key] of [
        [{ status: 404 }, "proof_file_not_found"],
        [{ fail: "timeout" }, "proof_temporarily_unavailable"],
        [{ fail: "private" }, "proof_unsafe_target"],
      ] as const) {
        yield* Ref.set(harness.replies, new Map([[url, [reply]]]));
        expect(yield* check).toEqual(alert(key));
      }

      const instructions = yield* select("dns");
      const name = instructions?.recordName ?? "";
      const record = (owner: string, value: string) => ({
        rcode: "noerror" as const,
        records: [{ name: owner, type: 16, class: 1, data: [new TextEncoder().encode(value)] }],
      });
      for (const [found, key] of [
        [{ rcode: "noerror", records: [] }, "proof_record_not_found"],
        [record(name, "another value"), "proof_invalid"],
        [new DnsLookupFailed({ reason: "timeout" }), "proof_temporarily_unavailable"],
        [new DnsLookupFailed({ reason: "resolver_disagreement" }), "proof_resolvers_disagree"],
      ] as const) {
        yield* Ref.set(harness.dns, new Map([[name, found]]));
        expect(yield* check).toEqual(alert(key));
      }
      // A wildcard record answers each name, so it does not prove this one.
      const wildcard = new Map<string, DnsAnswer>();
      wildcard.get = (query) => record(query, challengeOf(instructions));
      yield* Ref.set(harness.dns, wildcard);
      expect(yield* check).toEqual(alert("proof_wildcard_record"));
      expect((yield* view(token)).view._tag).toBe("Setup");

      yield* Ref.set(harness.dns, new Map([[name, record(name, challengeOf(instructions))]]));
      const checked = yield* act(ports, { action: "check_proof", sessionToken: token });
      expect(checked.notice).toEqual(status("proof_confirmed"));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("needs a proof method, and closes a setup after a day", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const token = yield* openSetup(ports, "expired-proof.example.com");
      const check = Effect.map(
        act(ports, { action: "check_proof", sessionToken: token }),
        (answer) => answer.notice,
      );
      expect(yield* check).toEqual(alert("private_setup_error"));
      yield* act(ports, {
        action: "select_proof_method",
        sessionToken: token,
        fields: { method: "file" },
      });
      yield* TestClock.adjust(DAY - 1);
      expect(yield* check).toEqual(alert("proof_file_not_found"));
      yield* TestClock.adjust(1);
      expect(yield* check).toEqual(alert("private_setup_error"));
      expect((yield* view(token)).sessionValid).toBe(false);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("checks a proof only for the session of a setup", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "proven.example.com");
      const check = (sessionToken: string) => act(ports, { action: "check_proof", sessionToken });
      const refused = { notice: alert("private_setup_error"), session: { _tag: "Keep" } };
      expect(yield* check("")).toMatchObject({ ...refused, redirect: "/en/monitoring" });
      // A second post of the form, after the proof, leads to the site.
      expect(yield* check(owner.token)).toMatchObject({ ...refused, redirect: owner.path });
      const saved = yield* owner.run("save_to_workspace");
      const workspace = saved.session._tag === "Set" ? saved.session.token : "";
      expect(yield* check(workspace)).toMatchObject({ ...refused, redirect: "/en/monitoring" });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the actions of a monitoring site", () => {
  it.effect("locks a site action without a site or with the session of a setup", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "guarded.example.com");
      const setup = yield* openSetup(ports, "other-setup.example.com");
      const pause = (sessionToken: string, siteId: string | null) =>
        act(ports, { action: "pause", sessionToken, siteId });
      const notice = alert("access_not_verified");
      expect(yield* pause(owner.token, null)).toMatchObject({ redirect: "/en/monitoring", notice });
      expect(yield* pause(setup, owner.siteId)).toMatchObject({ redirect: owner.path, notice });
      expect((yield* siteRow(owner.siteId))?.status).toBe("verified");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("accepts a starting point only with checks that its scan passed", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "baseline.example.com");
      const other = yield* scanOf("elsewhere.example.com", [["1.1", "pass"]]);
      const scan = yield* scanOf("baseline.example.com", [
        ["1.1", "pass"],
        ["1.2", "fail"],
        ["1.3", "partial"],
      ]);
      const policy = Effect.map(
        Effect.flatMap(Effect.service(Monitoring), (monitoring) =>
          monitoring.currentPolicy(owner.siteId),
        ),
        Option.getOrNull,
      );
      for (const [scanId, selected_checks] of [
        [other.id, ["1.1"]],
        [uuidV4Unsafe(), ["1.1"]],
        [scan.id, []],
        [scan.id, ["1.1", "1.2"]],
        [scan.id, ["1.1", "9.9"]],
      ] as const) {
        const refused = yield* owner.run("choose_baseline", { scan: scanId, selected_checks });
        expect(refused).toMatchObject({
          redirect: owner.path,
          notice: alert("starting_point_invalid_selection"),
        });
        expect(yield* policy).toBeNull();
      }
      const chosen = yield* owner.run("choose_baseline", {
        scan: scan.id,
        selected_checks: ["1.3", "1.1", "1.3"],
      });
      expect(chosen).toMatchObject({ redirect: owner.path, notice: null });
      const stored = yield* policy;
      expect(stored?.baseline_scan_id).toBe(scan.id);
      // A partial result stays the minimum: the policy does not ask for more than the scan had.
      expect(stored?.required_checks).toEqual(
        expect.arrayContaining([
          { id: "1.1", minimum_status: "pass" },
          { id: "1.3", minimum_status: "partial" },
        ]),
      );
      expect(stored?.required_checks).toHaveLength(2);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("starts the scan of a starting point, and tells when it did not start", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "first-scan.example.com");
      const url = "https://first-scan.example.com";
      expect((yield* owner.run("start_baseline_scan")).notice).toEqual(status("scan_started"));
      const fresh = yield* owner.run("start_fresh_baseline_scan");
      expect(fresh).toMatchObject({ redirect: owner.path, notice: status("scan_started") });
      expect(yield* Ref.get(ports.scans)).toEqual([
        { url, fresh: false },
        { url, fresh: true },
      ]);
      yield* Ref.set(ports.faults, new Set(["scan" as const]));
      expect((yield* owner.run("start_baseline_scan")).notice).toEqual(alert("scan_start_failed"));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("activates and changes a schedule, and tells why it did not", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "schedule.example.com");
      const sql = yield* SqlClient.SqlClient;
      const scan = yield* scanOf("schedule.example.com", [["1.1", "pass"]]);
      const schedule = Effect.map(siteRow(owner.siteId), (site) => site?.schedule);
      // Without a starting point, there is nothing to compare a check with.
      expect((yield* owner.run("activate", { schedule: "daily" })).notice).toEqual(
        alert("activation_failed"),
      );
      // The form posts one selected check as a text, and more checks as a list.
      expect(
        (yield* owner.run("choose_baseline", { scan: scan.id, selected_checks: "1.1" })).notice,
      ).toBeNull();
      expect((yield* owner.run("activate", { schedule: "hourly" })).notice).toEqual(
        alert("activation_failed"),
      );
      const setChannel = (state: "verified" | "disabled") =>
        sql`UPDATE monitoring_channels SET status = ${state} WHERE monitored_site_id = ${owner.siteId}`;
      yield* setChannel("disabled");
      expect((yield* owner.run("activate", { schedule: "daily" })).notice).toEqual(
        alert("activation_missing_verified_email"),
      );
      expect(yield* schedule).toBeNull();
      yield* setChannel("verified");

      // The site keeps its new schedule when the queue does not work: the alarm job finds it.
      yield* Ref.set(ports.faults, new Set(["queue" as const]));
      expect((yield* owner.run("activate", { schedule: "weekly" })).notice).toBeNull();
      expect(yield* schedule).toBe("weekly");
      yield* Ref.set(ports.faults, new Set());

      expect((yield* owner.run("update_schedule", { schedule: "hourly" })).notice).toEqual(
        alert("failed"),
      );
      expect(yield* schedule).toBe("weekly");
      expect(yield* Ref.get(ports.jobs)).toEqual([]);
      expect((yield* owner.run("update_schedule", { schedule: "daily" })).notice).toEqual(
        status("saved"),
      );
      expect(yield* schedule).toBe("daily");
      expect(Arr.map(yield* Ref.get(ports.jobs), (job) => job.message)).toEqual([
        { _tag: "SiteAlarm", siteId: owner.siteId },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sets the alarm of a site at its activation", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "alarm.example.com");
      const scan = yield* scanOf("alarm.example.com", [["1.1", "pass"]]);
      yield* owner.run("choose_baseline", { scan: scan.id, selected_checks: ["1.1"] });
      expect(yield* Ref.get(ports.jobs)).toEqual([]);
      yield* owner.run("activate", { schedule: "daily" });
      expect(Arr.map(yield* Ref.get(ports.jobs), (job) => job.message)).toEqual([
        { _tag: "SiteAlarm", siteId: owner.siteId },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("tells when a new check of the ownership did not start", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "recheck.example.com");
      expect((yield* owner.run("check_site_verification")).notice).toEqual(status("checking"));
      yield* Ref.set(ports.faults, new Set(["queue" as const]));
      for (const action of ["check_site_verification", "reverify_ownership"] as const) {
        expect(yield* owner.run(action), action).toMatchObject({
          redirect: owner.path,
          notice: alert("verification_request_failed"),
        });
      }
      const method = yield* owner.run("select_reverification_method", { method: "post" });
      expect(method.notice).toEqual(alert("verification_method_failed"));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("deletes a site only after a fresh sign-in", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "removed.example.com");
      yield* TestClock.adjust("16 minutes");
      const asked = yield* owner.run("remove_monitoring");
      expect(asked).toMatchObject({ redirect: owner.path, notice: status("confirmation_sent") });
      expect(yield* siteRow(owner.siteId)).not.toBeNull();
      const link = opened(yield* openLink(ports));
      expect(link.redirect).toBe(owner.path);
      expect(yield* sentTo).toEqual(["owner@example.com"]);
      const removed = yield* act(ports, {
        action: "remove_monitoring",
        sessionToken: link.token,
        siteId: owner.siteId,
      });
      expect(removed).toMatchObject({ redirect: "/en/monitoring", notice: null });
      expect(yield* siteRow(owner.siteId)).toBeNull();
      expect((yield* view(link.token, owner.siteId)).view).toEqual({
        _tag: "PrivateAccessRequired",
        siteId: owner.siteId,
      });
      expect(yield* sentTo).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends a sign-in link to the current address on request, inside the rate limit", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "confirmation.example.com");
      const other = { email: "other@example.com" };
      expect((yield* owner.run("request_sensitive_confirmation", other)).notice).toEqual(
        status("confirmation_sent"),
      );
      expect(yield* sentTo).toEqual(["owner@example.com"]);
      yield* Ref.set(ports.faults, new Set(["rate_limit" as const]));
      for (const action of ["request_sensitive_confirmation", "request_email_change"] as const) {
        expect(yield* owner.run(action, other), action).toMatchObject({
          redirect: owner.path,
          notice: alert("rate_limited_request"),
        });
      }
      expect(yield* sentTo).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("the links of the monitoring e-mails", () => {
  it.effect("opens the site in its own language, and warns the address before a change", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "links.example.com");
      const setup = yield* act(ports, {
        action: "request_setup",
        locale: "nl",
        fields: { url: "https://links-nl.example.com", email: "owner@example.com" },
      });
      expect(setup.form?.state).toBe("email_sent");
      expect(opened(yield* openLink(ports)).redirect).toBe("/nl/monitoring");
      yield* sentTo;

      yield* owner.run("request_email_change", { email: "moved@example.com" });
      expect(yield* Effect.map(siteRow(owner.siteId), (site) => site?.access_email)).toBe(
        "Owner@Example.com",
      );
      const changed = yield* openLink(ports, "nl");
      expect(opened(changed).redirect).toBe(owner.path);
      expect(yield* sentTo).toEqual(["moved@example.com", "owner@example.com"]);
      expect((yield* siteRow(owner.siteId))?.access_email).toBe("moved@example.com");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("confirms an e-mail channel, and no channel for another link", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "channel-link.example.com");
      const { actor } = yield* sessionActor({
        sessionId: yield* sessionId(owner.token),
        siteId: owner.siteId,
      });
      const created = yield* createChannel({
        actor,
        siteId: owner.siteId,
        body: { kind: "email", request_id: uuidV4Unsafe(), target: "alerts@example.com" },
      });
      if (created.email === null) {
        return yield* Effect.die("no channel e-mail");
      }
      yield* deliverChannelEmail(created.email);
      const token = yield* lastLink;
      const confirm = (value: string) =>
        confirmEmailChannel(value).pipe(Effect.provide(ports.layer));
      const channelStatus = Effect.gen(function* () {
        const channels = yield* (yield* Monitoring).channels(owner.siteId);
        return Arr.findFirst(channels, (channel) => channel.id === created.channel.id).pipe(
          Option.map((channel) => channel.status),
          Option.getOrNull,
        );
      });
      expect(yield* confirm(`${token}x`)).toEqual({ _tag: "Invalid" });
      expect(yield* channelStatus).toBe("pending");
      expect(yield* confirm(token)).toEqual({ _tag: "Verified" });
      expect(yield* channelStatus).toBe("verified");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives a new management token once for a recovery link", () =>
    Effect.gen(function* () {
      const ports = yield* pagePorts;
      const owner = yield* ownerOf(ports, "token-link.example.com");
      const message = yield* requestRecovery(owner.siteId);
      if (message === null) {
        return yield* Effect.die("no recovery e-mail");
      }
      yield* deliverChannelEmail(message);
      const token = yield* lastLink;
      const use = useRecoveryLink(token).pipe(Effect.provide(ports.layer));
      const recovered = yield* use;
      expect(recovered._tag).toBe("Recovered");
      expect(yield* use).toEqual({ _tag: "Invalid" });

      // The new token works: it moves the site to an e-mail address.
      yield* sentTo;
      const managementToken =
        recovered._tag === "Recovered" ? recovered.managementToken : "no token";
      const migrate = migrateLegacyAccess({
        siteId: owner.siteId,
        managementToken,
        email: "legacy@example.com",
        locale: "en",
        ip: IP,
      }).pipe(Effect.provide(ports.layer));
      yield* Ref.set(ports.faults, new Set(["rate_limit" as const]));
      expect(yield* migrate).toEqual({ _tag: "Accepted" });
      expect(yield* sentTo).toEqual([]);
      yield* Ref.set(ports.faults, new Set());
      expect(yield* migrate).toEqual({ _tag: "Accepted" });
      expect(opened(yield* openLink(ports)).redirect).toBe(owner.path);
      expect(yield* sentTo).toEqual(["legacy@example.com", "owner@example.com"]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
