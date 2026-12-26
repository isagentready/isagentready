/**
 * The ownership checks from the request to the database: what each answer of
 * the site does to a monitored site and to a pending setup.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { selectProofMethod } from "../src/Access.ts";
import { DnsLookupFailed, DnsResolver } from "../src/DnsOwnership.ts";
import { OWNERSHIP_FAILURE_LIMIT, OWNERSHIP_LIFETIME_MS } from "../src/Ownership.ts";
import { recheckOwnership, verifyPendingSetup } from "../src/OwnershipChecks.ts";
import { RECHECK_INTERVAL_MS } from "../src/Schedule.ts";
import { authorizeManagementToken, createClaim } from "../src/Sites.ts";
import { sessionId, setupSession, tag } from "./access-helpers.ts";
import { channels, runWithScan } from "./delivery-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { flowLayer, Harness } from "./support.ts";

const NOW = 90 * DAY;
const MISSING = "00000000-0000-4000-8000-000000000000";

const proofUrl = (domain: string) => `https://${domain}/.well-known/isagentready-verification.txt`;

const txtRecord = (name: string, value: string) => ({
  rcode: "noerror" as const,
  records: [{ name, type: 16, class: 1, data: [new TextEncoder().encode(value)] }],
});

describe("Ownership recheck", () => {
  it.effect("counts only a missing file or a wrong body as a failure", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("file-answers.example.com");
      yield* TestClock.setTime(NOW);
      const after = (
        reply:
          | {
              readonly status: number;
              readonly body?: string;
              readonly headers?: Readonly<Record<string, string>>;
            }
          | { readonly fail: "timeout" | "private" },
      ) =>
        Effect.gen(function* () {
          yield* Ref.set(
            harness.replies,
            new Map([[proofUrl("file-answers.example.com"), [reply]]]),
          );
          yield* TestClock.adjust(RECHECK_INTERVAL_MS);
          const result = yield* recheckOwnership(site.id);
          return result.kind === "checked"
            ? [result.outcome, result.site.ownership_failure_count]
            : [];
        });
      const operational = (reason: string, count: number) => [
        { kind: "operational", reason },
        count,
      ];
      const failure = (reason: string, count: number) => [{ kind: "exact_failure", reason }, count];
      expect(yield* after({ status: 503 })).toEqual(operational("invalid_status", 0));
      expect(yield* after({ status: 200, headers: { "content-type": "text/html" } })).toEqual(
        operational("invalid_content_type", 0),
      );
      expect(yield* after({ fail: "timeout" })).toEqual(operational("temporarily_unavailable", 0));
      expect(yield* after({ fail: "private" })).toEqual(operational("unsafe_target", 0));
      expect(yield* after({ status: 404 })).toEqual(failure("file_not_found", 1));
      expect(yield* after({ status: 200, body: "other" })).toEqual(failure("invalid_proof", 2));
      const [request] = yield* Ref.get(harness.requests);
      expect(request).toMatchObject({ method: "GET", options: { maxRedirects: 0, maxRetries: 0 } });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the IsAgentReady audit user agent on file proof requests", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { site } = yield* verifiedSite("ua-recheck.example.com");
      yield* TestClock.setTime(NOW);
      yield* recheckOwnership(site.id);
      const consumed = yield* setupSession("ua-setup.example.com");
      const id = yield* sessionId(consumed.sessionToken);
      yield* selectProofMethod({ sessionId: id, method: "file" });
      yield* Effect.flip(verifyPendingSetup(id));
      const requests = yield* Ref.get(harness.requests);
      expect(requests).toHaveLength(2);
      for (const request of requests) {
        expect(request.options?.headers).toEqual([
          ["user-agent", "IsAgentReady/1.0 (+https://isagentready.com)"],
        ]);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("counts a wrong or a wildcard record as a failure, and an outage as none", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("dns-answers.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_method = 'dns' WHERE id = ${site.id}`;
      yield* TestClock.setTime(NOW);
      const name = "_isagentready.dns-answers.example.com";
      const outcome = (answer: ReturnType<typeof txtRecord> | DnsLookupFailed) =>
        Effect.gen(function* () {
          yield* Ref.set(harness.dns, new Map([[name, answer]]));
          yield* TestClock.adjust(1000);
          const result = yield* recheckOwnership(site.id);
          return result.kind === "checked" ? result.outcome : result.kind;
        });
      expect(yield* outcome(txtRecord(name, "isagentready-domain-verification=fixed"))).toEqual({
        kind: "verified",
      });
      expect(yield* outcome(txtRecord(name, "other"))).toEqual({
        kind: "exact_failure",
        reason: "invalid_proof",
      });
      expect(yield* outcome({ rcode: "noerror", records: [] })).toEqual({
        kind: "exact_failure",
        reason: "record_not_found",
      });
      expect(yield* outcome(new DnsLookupFailed({ reason: "timeout" }))).toEqual({
        kind: "operational",
        reason: "temporarily_unavailable",
      });
      // A zone that gives the proof for each name proves no control of this name.
      const wildcard = yield* recheckOwnership(site.id).pipe(
        Effect.provideService(DnsResolver, {
          lookupTxt: (queried) =>
            Effect.succeed(txtRecord(queried, "isagentready-domain-verification=fixed")),
        }),
      );
      expect(wildcard).toMatchObject({
        outcome: { kind: "exact_failure", reason: "wildcard_record" },
      });
      yield* sql`UPDATE monitored_sites SET challenge_expires_at = 1 WHERE id = ${site.id}`;
      expect(yield* outcome(txtRecord(name, "other"))).toEqual({
        kind: "operational",
        reason: "temporarily_unavailable",
      });
      expect(yield* Ref.get(harness.requests)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives the unsent alerts again after a repeated message", () =>
    Effect.gen(function* () {
      const setup = yield* verifiedSite("lost-again.example.com");
      yield* channels(setup.site.id);
      yield* runWithScan(setup, 2 * DAY, [["1.1", "pass"]]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET ownership_failure_count = 2 WHERE id = ${setup.site.id}`;
      yield* TestClock.setTime(NOW);
      const lost = yield* recheckOwnership(setup.site.id);
      expect(lost.kind === "checked" ? lost.deliveries : []).toHaveLength(2);
      yield* TestClock.adjust(1000);
      const again = yield* recheckOwnership(setup.site.id);
      expect(again.kind === "checked" ? [again.site.status, again.deliveries] : []).toEqual([
        "ownership_lost",
        lost.kind === "checked" ? lost.deliveries : [],
      ]);

      // Another message lost the ownership after this message read the site.
      const monitoring = yield* Monitoring;
      const raced = Effect.gen(function* () {
        const reads = yield* Ref.make(0);
        return yield* recheckOwnership(setup.site.id).pipe(
          Effect.provideService(Monitoring, {
            ...monitoring,
            getSite: (id) =>
              Effect.flatMap(
                Ref.getAndUpdate(reads, (count) => count + 1),
                (count) => (count === 0 ? Effect.succeedSome(setup.site) : monitoring.getSite(id)),
              ),
          }),
        );
      });
      expect(yield* raced).toEqual({
        kind: "changed",
        deliveries: lost.kind === "checked" ? lost.deliveries : [],
      });
      // A site that is not lost sends no alert again.
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${setup.site.id}`;
      expect(yield* raced).toEqual({ kind: "changed", deliveries: [] });
      yield* sql`UPDATE monitored_sites SET status = 'verified', ownership_failure_count = 0,
        ownership_failed_at = NULL WHERE id = ${setup.site.id}`;
      expect(yield* recheckOwnership(setup.site.id)).toMatchObject({
        site: { status: "verified", ownership_failure_count: 1 },
        deliveries: [],
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("has no alert for a lost site without a run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("lost-without-run.example.com");
      yield* sql`UPDATE monitored_sites SET status = 'ownership_lost' WHERE id = ${site.id}`;
      yield* TestClock.setTime(NOW);
      expect(yield* recheckOwnership(site.id)).toMatchObject({ kind: "checked", deliveries: [] });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("writes nothing when the site changed during the request", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const monitoring = yield* Monitoring;
      const { site } = yield* verifiedSite("changed-site.example.com");
      yield* TestClock.setTime(NOW);
      const paused = (yield* monitoring.getSite(site.id)).pipe(Option.getOrThrow);
      yield* sql`UPDATE monitored_sites SET status = 'paused', updated_at = 2000 WHERE id = ${site.id}`;
      const result = yield* recheckOwnership(site.id).pipe(
        // The first read gives the row from before the change.
        Effect.provideService(Monitoring, {
          ...monitoring,
          getSite: () => Effect.succeedSome(paused),
        }),
      );
      expect(result).toEqual({ kind: "changed", deliveries: [] });
      expect(yield* recheckOwnership(MISSING)).toEqual({ kind: "missing" });
      const rows = yield* sql`SELECT status, ownership_failure_count FROM monitored_sites`;
      expect(rows).toEqual([{ status: "paused", ownership_failure_count: 0 }]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("A valid proof that lost its write", () => {
  const PROOF = "isagentready-domain-verification=fixed";
  const HOLD = 1000;

  /**
   * Holds a valid proof response, runs `during`, then releases the response.
   * `during` starts `HOLD` ms after the start of the held check.
   */
  const heldProof = <A, E, R>(siteId: string, during: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const transport = yield* OutboundTransport;
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const check = yield* recheckOwnership(siteId).pipe(
        Effect.provideService(OutboundTransport, {
          ...transport,
          request: (url) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return {
                status: 200,
                headers: { "content-type": "text/plain" },
                body: new TextEncoder().encode(PROOF),
                finalUrl: url,
              };
            }),
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* TestClock.adjust(HOLD);
      yield* during;
      yield* Deferred.succeed(release, undefined);
      return yield* Fiber.join(check);
    });

  const answers = (domain: string, status: number) =>
    Effect.flatMap(Harness, (harness) =>
      Ref.set(harness.replies, new Map([[proofUrl(domain), [{ status }]]])),
    );

  const storedSite = (siteId: string) =>
    Effect.flatMap(Monitoring, (monitoring) =>
      Effect.map(monitoring.getSite(siteId), Option.getOrThrow),
    );

  it.effect("renews the ownership after a temporary fault of another check", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("held-fault.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_failure_count = 2, ownership_failed_at = 5
        WHERE id = ${site.id}`;
      yield* answers("held-fault.example.com", 503);
      yield* TestClock.setTime(NOW);
      const result = yield* heldProof(
        site.id,
        Effect.gen(function* () {
          expect(yield* recheckOwnership(site.id)).toMatchObject({
            kind: "checked",
            outcome: { kind: "operational" },
          });
        }),
      );
      expect(result).toMatchObject({ kind: "checked", outcome: { kind: "verified" } });
      const at = NOW + HOLD;
      expect(yield* storedSite(site.id)).toMatchObject({
        status: "verified",
        ownership_verified_at: at,
        ownership_checked_at: at,
        ownership_expires_at: at + OWNERSHIP_LIFETIME_MS,
        challenge_expires_at: at + OWNERSHIP_LIFETIME_MS,
        ownership_failure_count: 0,
        ownership_failed_at: null,
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("clears a failure that another check counted, and keeps a pause", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("held-failure.example.com");
      yield* answers("held-failure.example.com", 404);
      yield* TestClock.setTime(NOW);
      const result = yield* heldProof(
        site.id,
        Effect.gen(function* () {
          yield* recheckOwnership(site.id);
          expect((yield* storedSite(site.id)).ownership_failure_count).toBe(1);
          yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site.id}`;
        }),
      );
      expect(result).toMatchObject({
        kind: "checked",
        site: { status: "paused", ownership_failure_count: 0, ownership_failed_at: null },
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  /** Each change during the hold, with the row that must stay as the change left it. */
  const refusals = [
    ["a new token version", "ownership_token_version = 2"],
    ["another method", "ownership_method = 'dns'"],
    ["a new challenge", "ownership_challenge = 'isagentready-domain-verification=other'"],
    ["an expired challenge", `challenge_expires_at = ${NOW + HOLD}`],
    [
      "three failures that ended the ownership",
      "status = 'ownership_lost', ownership_failure_count = 3",
    ],
  ] as const;

  it.effect.each(refusals)("does not store the proof after %s", ([, change]) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("held-refused.example.com");
      yield* TestClock.setTime(NOW);
      const changed = yield* Ref.make(site);
      const result = yield* heldProof(
        site.id,
        Effect.gen(function* () {
          yield* sql`UPDATE monitored_sites SET ${sql.literal(change)}, updated_at = ${NOW + 1}
            WHERE id = ${site.id}`;
          yield* Ref.set(changed, yield* storedSite(site.id));
        }),
      );
      expect(result).toEqual({ kind: "changed", deliveries: [] });
      expect(yield* storedSite(site.id)).toEqual(yield* Ref.get(changed));
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("does not store the proof after a loss and a new proof", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("held-regained.example.com");
      yield* sql`UPDATE monitored_sites SET ownership_failure_count = 2 WHERE id = ${site.id}`;
      yield* TestClock.setTime(NOW);
      const changed = yield* Ref.make(site);
      const statuses = yield* Ref.make<ReadonlyArray<string>>([]);
      const check = (reply: { readonly status: number; readonly body?: string }) =>
        Effect.gen(function* () {
          yield* Ref.set(
            harness.replies,
            new Map([[proofUrl("held-regained.example.com"), [reply]]]),
          );
          yield* recheckOwnership(site.id);
          const { status } = yield* storedSite(site.id);
          yield* Ref.update(statuses, (list) => [...list, status]);
        });
      const result = yield* heldProof(
        site.id,
        Effect.gen(function* () {
          yield* check({ status: 404 });
          yield* check({ status: 200, body: PROOF });
          yield* check({ status: 404 });
          yield* Ref.set(changed, yield* storedSite(site.id));
        }),
      );
      expect(yield* Ref.get(statuses)).toEqual(["ownership_lost", "verified", "verified"]);
      expect(result).toEqual({ kind: "changed", deliveries: [] });
      const stored = yield* storedSite(site.id);
      expect(stored).toEqual(yield* Ref.get(changed));
      expect(stored.ownership_failure_count).toBe(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("verifies a pending claim with its event after a temporary fault", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("held-claim.example.com", { schedule: null });
      yield* sql`UPDATE monitored_sites SET status = 'pending', ownership_verified_at = NULL,
        ownership_expires_at = NULL WHERE id = ${site.id}`;
      yield* answers("held-claim.example.com", 503);
      yield* TestClock.setTime(NOW);
      const result = yield* heldProof(site.id, recheckOwnership(site.id));
      expect(result).toMatchObject({ kind: "checked", site: { status: "verified" } });
      expect(
        yield* sql`SELECT kind, occurred_at FROM monitoring_events
          WHERE monitored_site_id = ${site.id} AND kind = 'ownership_verified'`,
      ).toEqual([{ kind: "ownership_verified", occurred_at: NOW + HOLD }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("does not store the proof of a deleted site", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { site } = yield* verifiedSite("held-deleted.example.com", { schedule: null });
      yield* TestClock.setTime(NOW);
      const result = yield* heldProof(
        site.id,
        sql`DELETE FROM monitored_sites WHERE id = ${site.id}`,
      );
      expect(result).toEqual({ kind: "changed", deliveries: [] });
      expect(yield* sql`SELECT id FROM monitored_sites`).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  /** Runs the held check while another write comes before each of its first `conflicts` writes. */
  const withConflicts = (siteId: string, conflicts: number) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const monitoring = yield* Monitoring;
      const writes = yield* Ref.make(0);
      const result = yield* heldProof(siteId, Effect.void).pipe(
        Effect.provideService(Monitoring, {
          ...monitoring,
          changeSite: (...input) =>
            Effect.gen(function* () {
              const write = yield* Ref.updateAndGet(writes, (count) => count + 1);
              if (write <= conflicts) {
                yield* Effect.orDie(
                  sql`UPDATE monitored_sites SET updated_at = updated_at + 1 WHERE id = ${siteId}`,
                );
              }
              return yield* monitoring.changeSite(...input);
            }),
        }),
      );
      return [result.kind, yield* Ref.get(writes)];
    });

  it.effect("tries again a fixed number of times", () =>
    Effect.gen(function* () {
      const { site } = yield* verifiedSite("held-busy.example.com");
      yield* TestClock.setTime(NOW);
      expect(yield* withConflicts(site.id, Number.POSITIVE_INFINITY)).toEqual(["changed", 4]);
      expect(yield* storedSite(site.id)).toMatchObject({ ownership_verified_at: 1000 });
      expect(yield* withConflicts(site.id, 3)).toEqual(["checked", 4]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("Proof of a pending setup", () => {
  const pendingSetup = (domain: string, method: "file" | "dns") =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_000_000);
      const consumed = yield* setupSession(domain);
      const id = yield* sessionId(consumed.sessionToken);
      const { instructions } = yield* selectProofMethod({ sessionId: id, method });
      return { id, instructions };
    });

  it.effect("names the reason of each failed file proof", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { id, instructions } = yield* pendingSetup("setup-file.example.com", "file");
      const reason = (
        reply:
          | { readonly status: number; readonly body?: string }
          | { readonly fail: "timeout" | "private" },
      ) =>
        Effect.gen(function* () {
          yield* Ref.set(harness.replies, new Map([[instructions.proofUrl ?? "", [reply]]]));
          const error = yield* Effect.flip(verifyPendingSetup(id));
          return "reason" in error ? error.reason : tag(error);
        });
      expect(yield* reason({ status: 404 })).toBe("file_not_found");
      expect(yield* reason({ status: 500 })).toBe("invalid_proof");
      expect(yield* reason({ status: 200, body: "other" })).toBe("invalid_proof");
      expect(yield* reason({ fail: "timeout" })).toBe("temporarily_unavailable");
      expect(yield* reason({ fail: "private" })).toBe("unsafe_target");
      const sql = yield* SqlClient.SqlClient;
      expect(yield* sql`SELECT id FROM monitored_sites`).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("names a missing record of a DNS proof", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { id, instructions } = yield* pendingSetup("setup-dns.example.com", "dns");
      const empty = { rcode: "noerror" as const, records: [] };
      yield* Ref.set(harness.dns, new Map([[instructions.recordName ?? "", empty]]));
      expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
        reason: "record_not_found",
      });
      expect(yield* Ref.get(harness.requests)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  /** The proof error of a setup with one changed column. The step restores the column. */
  const refusalWith = (
    setupId: string,
    table: string,
    column: string,
    value: string | number | Uint8Array | null,
  ) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const set = (to: unknown) => sql`UPDATE ${sql(table)} SET ${sql(column)} = ${to}`;
      const rows = yield* sql`SELECT ${sql(column)} AS value FROM ${sql(table)}`;
      yield* set(value);
      const error = yield* Effect.flip(verifyPendingSetup(setupId));
      yield* Effect.forEach(rows, (row) => set(row["value"]));
      return error;
    });

  it.effect("refuses each session and setup that may not verify, before a request", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { id } = yield* pendingSetup("setup-denied.example.com", "file");
      const now = 1_000_000;
      const sessions = "monitoring_browser_sessions";
      const setups = "monitoring_pending_setups";
      for (const [table, column, value, reason] of [
        [sessions, "revoked_at", now, "not_authorized"],
        [sessions, "idle_expires_at", now, "expired"],
        [sessions, "email_digest", new Uint8Array(32).fill(1), "not_authorized"],
        [setups, "purpose", "access", "not_authorized"],
        [setups, "cancelled_at", 1, "expired"],
        [setups, "consumed_at", 1, "expired"],
        [setups, "state", "email_confirmed", "not_authorized"],
        [setups, "proof_method", null, "not_authorized"],
        [setups, "challenge_expires_at", now, "expired"],
        [setups, "challenge_expires_at", now - 1, "expired"],
        [setups, "expires_at", now, "expired"],
        [setups, "expires_at", now - 1, "expired"],
      ] as const) {
        const error = yield* refusalWith(id, table, column, value);
        expect({ column, value, error }).toMatchObject({ column, value, error: { reason } });
      }
      expect(yield* Effect.flip(verifyPendingSetup(MISSING))).toMatchObject({
        reason: "not_authorized",
      });
      // Every refusal came before a request; the unchanged rows reach the proof.
      expect(yield* Ref.get(harness.requests)).toEqual([]);
      expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
        reason: "file_not_found",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("activates no site for a setup that was cancelled during the request", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const transport = yield* OutboundTransport;
      const { id, instructions } = yield* pendingSetup("setup-raced.example.com", "file");
      const reply = { status: 200, body: instructions.challenge };
      yield* Ref.set(harness.replies, new Map([[instructions.proofUrl ?? "", [reply]]]));
      const cancel = Effect.orDie(sql`UPDATE monitoring_pending_setups SET cancelled_at = 1`);
      const verified = verifyPendingSetup(id).pipe(
        Effect.provideService(OutboundTransport, {
          ...transport,
          request: (...input) => Effect.andThen(cancel, transport.request(...input)),
        }),
      );
      expect(yield* Effect.flip(verified)).toMatchObject({ reason: "not_authorized" });
      expect(yield* sql`SELECT id FROM monitored_sites`).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect.each(["before", "after"] as const)(
    "requires proof for an API claim made %s setup starts",
    (when) =>
      Effect.gen(function* () {
        const domain = "setup-claim.example.com";
        const create = createClaim({ url: `https://${domain}`, locale: "nl" });
        const earlier = when === "before" ? yield* create : null;
        const { id, instructions } = yield* pendingSetup(domain, "file");
        const claim = earlier ?? (yield* create);
        const harness = yield* Harness;
        const reply = (body: string) =>
          Ref.set(harness.replies, new Map([[claim.proofUrl, [{ status: 200, body }]]]));
        const site = (yield* Monitoring).getSite(claim.site.id);
        yield* reply(claim.challenge);
        expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
          reason: "invalid_proof",
        });
        expect(Option.getOrThrow(yield* site)).toEqual(claim.site);

        yield* reply(instructions.challenge);
        const verified = yield* verifyPendingSetup(id);
        expect(verified.siteId).toBe(claim.site.id);
        const current = Option.getOrThrow(yield* site);
        expect(current).toMatchObject({
          status: "verified",
          ownership_token_version: claim.site.ownership_token_version + 1,
          ownership_challenge: instructions.challenge,
          access_email_key: "owner@example.com",
          locale: "en",
          schedule: null,
        });
        expect(current.management_token_digest).not.toEqual(claim.site.management_token_digest);
        const previous = authorizeManagementToken({
          siteId: claim.site.id,
          token: claim.managementToken,
          requirement: "any",
        });
        expect(tag(yield* Effect.flip(previous))).toBe("NotFound");
        expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
          reason: "not_authorized",
        });
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect.each(["before the claim", "after the claim", "after the failures"] as const)(
    "accepts a setup started %s when no claim proof passed",
    (when) =>
      Effect.gen(function* () {
        const domain = "setup-failed-claim.example.com";
        const start = pendingSetup(domain, "dns");
        const first = when === "before the claim" ? yield* start : null;
        const claim = yield* createClaim({ url: `https://${domain}`, locale: "nl" });
        const pending = when === "after the claim" ? yield* start : first;
        for (let count = 0; count < OWNERSHIP_FAILURE_LIMIT; count++) {
          yield* TestClock.adjust(RECHECK_INTERVAL_MS);
          yield* recheckOwnership(claim.site.id);
        }
        const site = (yield* Monitoring).getSite(claim.site.id);
        expect(Option.getOrThrow(yield* site)).toMatchObject({
          status: "ownership_lost",
          ownership_verified_at: null,
        });
        const { id, instructions } = pending ?? (yield* start);
        const name = instructions.recordName ?? "";
        yield* Ref.set(
          (yield* Harness).dns,
          new Map([[name, txtRecord(name, instructions.challenge)]]),
        );
        expect((yield* verifyPendingSetup(id)).siteId).toBe(claim.site.id);
        expect(Option.getOrThrow(yield* site)).toMatchObject({
          status: "verified",
          ownership_failure_count: 0,
          ownership_token_version: claim.site.ownership_token_version + 1,
          ownership_method: "dns",
          locale: "en",
        });
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("accepts a setup proof when an API claim arrives during the request", () =>
    Effect.gen(function* () {
      const domain = "setup-during.example.com";
      const { id, instructions } = yield* pendingSetup(domain, "file");
      const harness = yield* Harness;
      const transport = yield* OutboundTransport;
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const reply = { status: 200, body: instructions.challenge };
      yield* Ref.set(harness.replies, new Map([[proofUrl(domain), [reply]]]));
      const check = yield* verifyPendingSetup(id).pipe(
        Effect.provideService(OutboundTransport, {
          ...transport,
          request: (...input) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return yield* transport.request(...input);
            }),
        }),
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      const claim = yield* createClaim({ url: `https://${domain}`, locale: "en" });
      yield* Deferred.succeed(release, undefined);
      expect((yield* Fiber.join(check)).siteId).toBe(claim.site.id);
      expect(yield* Ref.get(harness.requests)).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("refuses setup if the pending claim passed its own proof first", () =>
    Effect.gen(function* () {
      const domain = "setup-proven.example.com";
      const claim = yield* createClaim({ url: `https://${domain}`, locale: "en" });
      const { id, instructions } = yield* pendingSetup(domain, "file");
      const harness = yield* Harness;
      yield* Ref.set(
        harness.replies,
        new Map([
          [
            claim.proofUrl,
            [
              { status: 200, body: claim.challenge },
              { status: 200, body: instructions.challenge },
            ],
          ],
        ]),
      );
      expect(yield* recheckOwnership(claim.site.id)).toMatchObject({
        site: { status: "verified" },
      });
      expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
        reason: "not_authorized",
      });
      expect(yield* Ref.get(harness.requests)).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect.each(["verified", "paused", "ownership_lost"] as const)(
    "refuses setup after a previous proof when the site is %s",
    (status) =>
      Effect.gen(function* () {
        const { id } = yield* pendingSetup("setup-taken.example.com", "file");
        const { site } = yield* verifiedSite("setup-taken.example.com", { schedule: null });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE monitored_sites SET status = ${status} WHERE id = ${site.id}`;
        yield* TestClock.setTime(1_000_000);
        expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
          reason: "not_authorized",
        });
        expect(yield* Ref.get((yield* Harness).requests)).toEqual([]);
      }).pipe(Effect.provide(flowLayer)),
  );
});
