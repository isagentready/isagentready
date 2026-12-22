/**
 * The ownership checks from the request to the database: what each answer of
 * the site does to a monitored site and to a pending setup.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { Monitoring } from "@isagentready/db/Monitoring";
import { OutboundTransport } from "@isagentready/outbound-transport";
import { selectProofMethod } from "../src/Access.ts";
import { DnsLookupFailed, DnsResolver } from "../src/DnsOwnership.ts";
import { recheckOwnership, verifyPendingSetup } from "../src/OwnershipChecks.ts";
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
          yield* TestClock.adjust(1000);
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
      yield* sql`UPDATE monitored_sites SET status = 'verified', ownership_failure_count = 0
        WHERE id = ${setup.site.id}`;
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

  it.effect("refuses each session and setup that may not verify, before a request", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* pendingSetup("setup-denied.example.com", "file");
      /** The reason with one changed row; the change is undone after the check. */
      const denied = (
        change: Effect.Effect<unknown, unknown>,
        undo: Effect.Effect<unknown, unknown>,
      ) =>
        Effect.gen(function* () {
          yield* change;
          const error = yield* Effect.flip(verifyPendingSetup(id));
          yield* undo;
          return "reason" in error ? error.reason : tag(error);
        });
      const [session] = yield* sql<{ idle_expires_at: number; expires_at: number }>`SELECT
        idle_expires_at, expires_at FROM monitoring_browser_sessions WHERE id = ${id}`;
      const [setup] = yield* sql<{ expires_at: number; challenge_expires_at: number }>`SELECT
        expires_at, challenge_expires_at FROM monitoring_pending_setups`;
      const now = 1_000_000;
      expect(
        yield* denied(
          sql`UPDATE monitoring_browser_sessions SET revoked_at = ${now}`,
          sql`UPDATE monitoring_browser_sessions SET revoked_at = NULL`,
        ),
      ).toBe("not_authorized");
      expect(
        yield* denied(
          sql`UPDATE monitoring_browser_sessions SET idle_expires_at = ${now}`,
          sql`UPDATE monitoring_browser_sessions SET idle_expires_at = ${session?.idle_expires_at ?? 0}`,
        ),
      ).toBe("expired");
      expect(
        yield* denied(
          sql`UPDATE monitoring_browser_sessions SET email_digest = ${new Uint8Array(32).fill(1)}`,
          sql`UPDATE monitoring_browser_sessions SET email_digest =
            (SELECT email_digest FROM monitoring_pending_setups LIMIT 1)`,
        ),
      ).toBe("not_authorized");
      expect(
        yield* denied(
          sql`UPDATE monitoring_pending_setups SET challenge_expires_at = ${now}`,
          sql`UPDATE monitoring_pending_setups SET challenge_expires_at = ${setup?.challenge_expires_at ?? 0}`,
        ),
      ).toBe("expired");
      expect(
        yield* denied(
          sql`UPDATE monitoring_pending_setups SET expires_at = ${now}`,
          sql`UPDATE monitoring_pending_setups SET expires_at = ${setup?.expires_at ?? 0}`,
        ),
      ).toBe("expired");
      for (const [column, value, undo, reason] of [
        ["purpose", "access", "setup", "not_authorized"],
        ["cancelled_at", 1, null, "expired"],
        ["consumed_at", 1, null, "expired"],
        ["state", "email_confirmed", "proof_pending", "not_authorized"],
        ["proof_method", null, "file", "not_authorized"],
        ["challenge_expires_at", now - 1, setup?.challenge_expires_at ?? 0, "expired"],
        ["expires_at", now - 1, setup?.expires_at ?? 0, "expired"],
      ] as const) {
        const set = (to: string | number | null) =>
          sql`UPDATE monitoring_pending_setups SET ${sql(column)} = ${to}`;
        expect([column, yield* denied(set(value), set(undo))]).toEqual([column, reason]);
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

  it.effect("refuses a new setup for a website that got a site in the meantime", () =>
    Effect.gen(function* () {
      const { id } = yield* pendingSetup("setup-taken.example.com", "file");
      yield* verifiedSite("setup-taken.example.com");
      yield* TestClock.setTime(1_000_000);
      expect(yield* Effect.flip(verifyPendingSetup(id))).toMatchObject({
        reason: "not_authorized",
      });
      expect(yield* Ref.get((yield* Harness).requests)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});
