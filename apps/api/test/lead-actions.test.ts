/**
 * Private POST adapters for lead verification and unsubscribe:
 * `POST /internal/web/leads/verify` and `POST /internal/web/leads/unsubscribe`.
 */
import { describe, expect, it } from "@effect/vitest";
import { DatabaseError } from "@isagentready/db/Errors";
import { Leads } from "@isagentready/db/Leads";
import { Scanning } from "@isagentready/db/Scanning";
import { LeadLinks } from "@isagentready/leads/Links";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import fixture from "../../../packages/leads/test/fixtures/phoenix.json" with { type: "json" };
import { LeadActions, leadActions } from "../src/reportMail/actions.ts";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, type Recorder, testServices } from "./support/harness.ts";

const BASE = "https://api.example";
const FIXTURE_LEAD_ID = "f295849a-846b-42ca-ac2f-f577ce0c4434";
const FIXTURE_REQUEST_ID = "164cd761-4abd-4c79-8ebc-28fa03d9b003";
const FIXTURE_SIGNED_AT = 1_798_761_600_000;
const DAY_MS = 86_400_000;
const UNSUBSCRIBE_AGE_MS = 3650 * DAY_MS;

const linksLayer = LeadLinks.layer(
  { keys: [{ id: "fixture", secret: new Uint8Array(32).fill(89) }] },
  Redacted.make(Str.repeat(8)("fixture:")),
);

interface Options {
  readonly configured?: boolean;
  readonly failEnqueue?: Ref.Ref<boolean>;
  readonly leadsOverride?: Layer.Layer<Leads>;
}

const run = <A, E>(
  body: (
    recorder: Recorder,
    enqueued: Ref.Ref<ReadonlyArray<string>>,
  ) => Effect.Effect<
    A,
    E,
    | Layer.Success<ReturnType<typeof testServices>>
    | LeadLinks
    | Layer.Success<ReturnType<typeof memoryRequestQuota>>
    | Layer.Success<ReturnType<typeof burstLimit>>
    | Layer.Success<ReturnType<typeof faviconDoubles>>
  >,
  options: Options = {},
) =>
  Effect.gen(function* () {
    const recorder = yield* makeRecorder;
    const open = yield* Ref.make(true);
    const enqueued = yield* Ref.make<ReadonlyArray<string>>([]);
    const actions = Layer.succeed(
      LeadActions,
      leadActions(
        options.configured === false ? Option.none() : Option.some(linksLayer),
        ({ requestId }) =>
          Effect.gen(function* () {
            if (options.failEnqueue !== undefined && (yield* Ref.get(options.failEnqueue))) {
              return false;
            }
            yield* Ref.update(enqueued, (all) => [...all, requestId]);
            return true;
          }),
      ),
    );
    const base = Layer.mergeAll(
      testServices(recorder),
      memoryRequestQuota(new Map()),
      burstLimit(open),
      faviconDoubles(),
      linksLayer,
    );
    const withActions = Layer.merge(base, actions);
    const finalLayer =
      options.leadsOverride === undefined
        ? withActions
        : Layer.merge(withActions, options.leadsOverride);
    return yield* body(recorder, enqueued).pipe(Effect.provide(finalLayer));
  });

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const postJson = (path: string, body: unknown, ip = "198.51.100.7") =>
  Effect.flatMap(encodeJson(body).pipe(Effect.orDie), (encoded) =>
    serve(
      new Request(`${BASE}${path}`, {
        method: "POST",
        headers: { "cf-connecting-ip": ip, "content-type": "application/json" },
        body: encoded,
      }),
    ),
  );

const json = (response: Response) => Effect.promise((): Promise<unknown> => response.json());

const seedPendingRequest = (domain: string, email: string) =>
  Effect.gen(function* () {
    const leads = yield* Leads;
    const scanning = yield* Scanning;
    const { lead } = yield* leads.findOrCreate({ email });
    const site = yield* scanning.findOrCreateWebsite({ url: `https://${domain}/`, domain });
    const [scan] = yield* scanning.createScans([{ kind: "new", websiteId: site.id }], {
      methodologyVersion: "2026-10-30",
    });
    const request = yield* scanning.requestReport({
      leadId: lead.id,
      scanId: scan?.id ?? "",
      locale: "nl",
    });
    return { lead, request };
  });

const seedFixtureLead = (withPendingRequest: boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const scanning = yield* Scanning;
    yield* sql`INSERT INTO leads (id, email, email_key, source, inserted_at, updated_at)
      VALUES (${FIXTURE_LEAD_ID}, 'legacy@example.com', 'legacy@example.com', 'isagentready', ${FIXTURE_SIGNED_AT}, ${FIXTURE_SIGNED_AT})`;
    if (withPendingRequest) {
      const site = yield* scanning.findOrCreateWebsite({
        url: "https://legacy.example/",
        domain: "legacy.example",
      });
      const [scan] = yield* scanning.createScans([{ kind: "new", websiteId: site.id }], {
        methodologyVersion: "2026-10-30",
      });
      yield* sql`INSERT INTO report_requests (id, scan_id, lead_id, locale, status, inserted_at, updated_at)
        VALUES (${FIXTURE_REQUEST_ID}, ${scan?.id ?? ""}, ${FIXTURE_LEAD_ID}, 'nl', 'pending', ${FIXTURE_SIGNED_AT}, ${FIXTURE_SIGNED_AT})`;
    }
  });

describe("POST /internal/web/leads/verify", () => {
  it.effect("verifies a pending request, starts its report, and ignores query-string tokens", () =>
    run((_recorder, enqueued) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(10_000);
        const { lead, request } = yield* seedPendingRequest(
          "verify.example",
          "owner@verify.example",
        );
        const token = yield* (yield* LeadLinks).issue({
          purpose: "verify",
          leadId: lead.id,
          requestId: request.id,
        });

        const fromQuery = yield* postJson(
          `/internal/web/leads/verify?token=${encodeURIComponent(token)}`,
          {},
        );
        expect(fromQuery.status).toBe(400);
        expect(yield* json(fromQuery)).toEqual({ status: "invalid" });
        expect(fromQuery.headers.get("cache-control")).toBe("no-store");
        expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).email_verified_at).toBeNull();
        expect(yield* Ref.get(enqueued)).toEqual([]);

        const response = yield* postJson("/internal/web/leads/verify", { token });
        expect(response.status).toBe(200);
        expect(yield* json(response)).toEqual({ status: "verified" });
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).email_verified_at).toBe(
          10_000,
        );
        expect(yield* Ref.get(enqueued)).toEqual([request.id]);
      }),
    ),
  );

  it.effect("distinguishes verified-but-not-queued and allows retry with the same token", () =>
    Effect.gen(function* () {
      const failEnqueue = yield* Ref.make(true);
      yield* run(
        (_recorder, enqueued) =>
          Effect.gen(function* () {
            yield* TestClock.setTime(20_000);
            const { lead, request } = yield* seedPendingRequest(
              "retry.example",
              "retry@example.com",
            );
            const token = yield* (yield* LeadLinks).issue({
              purpose: "verify",
              leadId: lead.id,
              requestId: request.id,
            });

            const first = yield* postJson("/internal/web/leads/verify", { token });
            expect(first.status).toBe(503);
            expect(yield* json(first)).toEqual({ status: "enqueue_failed" });
            expect(first.headers.get("cache-control")).toBe("no-store");
            expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).email_verified_at).toBe(
              20_000,
            );
            expect(yield* Ref.get(enqueued)).toEqual([]);

            yield* Ref.set(failEnqueue, false);
            const retry = yield* postJson("/internal/web/leads/verify", { token });
            expect(retry.status).toBe(200);
            expect(yield* json(retry)).toEqual({ status: "verified" });
            expect(yield* Ref.get(enqueued)).toEqual([request.id]);
          }),
        { failEnqueue },
      );
    }),
  );

  it.effect("refuses completed, missing, expired, malformed, and cross-purpose verify links", () =>
    run((_recorder, enqueued) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(5_000);
        const { lead, request } = yield* seedPendingRequest("bounds.example", "bounds@example.com");
        const links = yield* LeadLinks;
        const verifyToken = yield* links.issue({
          purpose: "verify",
          leadId: lead.id,
          requestId: request.id,
        });
        const unsubscribeToken = yield* links.issue({ purpose: "unsubscribe", leadId: lead.id });
        const unknownRequestToken = yield* links.issue({
          purpose: "verify",
          leadId: lead.id,
          requestId: FIXTURE_REQUEST_ID,
        });

        for (const payload of [
          {},
          { token: null },
          { token: 42 },
          { token: unsubscribeToken },
          { token: unknownRequestToken },
        ]) {
          const response = yield* postJson("/internal/web/leads/verify", payload);
          expect(response.status).toBe(400);
          expect(yield* json(response)).toEqual({ status: "invalid" });
          expect(response.headers.get("cache-control")).toBe("no-store");
        }
        expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).email_verified_at).toBeNull();

        yield* TestClock.setTime(5_000 + DAY_MS + 1);
        const expired = yield* postJson("/internal/web/leads/verify", { token: verifyToken });
        expect(expired.status).toBe(400);
        expect(yield* json(expired)).toEqual({ status: "expired" });
        expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).email_verified_at).toBeNull();

        yield* TestClock.setTime(5_000 + DAY_MS);
        const atBoundary = yield* postJson("/internal/web/leads/verify", { token: verifyToken });
        expect(atBoundary.status).toBe(200);
        expect(yield* json(atBoundary)).toEqual({ status: "verified" });

        yield* (yield* Scanning).completeReportRequest(request.id, {
          filePath: "reports/done.pdf",
          fileSizeBytes: 12,
        });
        const completed = yield* postJson("/internal/web/leads/verify", { token: verifyToken });
        expect(completed.status).toBe(400);
        expect(yield* json(completed)).toEqual({ status: "invalid" });
        expect(yield* Ref.get(enqueued)).toEqual([request.id]);
      }),
    ),
  );

  it.effect("handles Phoenix request-bound and legacy email verification tokens", () =>
    run((_recorder, enqueued) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(FIXTURE_SIGNED_AT);
        const missingLead = yield* postJson("/internal/web/leads/verify", {
          token: fixture.verification,
        });
        expect(missingLead.status).toBe(400);
        expect(yield* json(missingLead)).toEqual({ status: "invalid" });

        yield* seedFixtureLead(true);
        yield* TestClock.setTime(FIXTURE_SIGNED_AT + DAY_MS + 1);
        const expiredLegacy = yield* postJson("/internal/web/leads/verify", {
          token: fixture.verification,
        });
        expect(expiredLegacy.status).toBe(400);
        expect(yield* json(expiredLegacy)).toEqual({ status: "expired" });
        expect(
          Option.getOrThrow(yield* (yield* Leads).get(FIXTURE_LEAD_ID)).email_verified_at,
        ).toBeNull();

        yield* TestClock.setTime(FIXTURE_SIGNED_AT);
        const legacy = yield* postJson("/internal/web/leads/verify", {
          token: fixture.verification,
        });
        expect(legacy.status).toBe(200);
        expect(yield* json(legacy)).toEqual({ status: "verified_legacy" });
        expect(
          Option.getOrThrow(yield* (yield* Leads).get(FIXTURE_LEAD_ID)).email_verified_at,
        ).toBe(FIXTURE_SIGNED_AT);
        expect(yield* Ref.get(enqueued)).toEqual([]);

        const requestBound = yield* postJson("/internal/web/leads/verify", {
          token: fixture.request,
        });
        expect(requestBound.status).toBe(200);
        expect(yield* json(requestBound)).toEqual({ status: "verified" });
        expect(yield* Ref.get(enqueued)).toEqual([FIXTURE_REQUEST_ID]);
      }),
    ),
  );
});

describe("POST /internal/web/leads/unsubscribe", () => {
  it.effect(
    "unsubscribes idempotently with l1 and Phoenix tokens and ignores query-string tokens",
    () =>
      run(() =>
        Effect.gen(function* () {
          yield* TestClock.setTime(FIXTURE_SIGNED_AT);
          const { lead, request } = yield* seedPendingRequest(
            "optout.example",
            "optout@example.com",
          );
          const links = yield* LeadLinks;
          const token = yield* links.issue({ purpose: "unsubscribe", leadId: lead.id });
          const verifyToken = yield* links.issue({
            purpose: "verify",
            leadId: lead.id,
            requestId: request.id,
          });

          const fromQuery = yield* postJson(
            `/internal/web/leads/unsubscribe?token=${encodeURIComponent(token)}`,
            {},
          );
          expect(fromQuery.status).toBe(400);
          expect(yield* json(fromQuery)).toEqual({ status: "invalid" });
          expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).unsubscribed_at).toBeNull();

          const wrongPurpose = yield* postJson("/internal/web/leads/unsubscribe", {
            token: verifyToken,
          });
          expect(wrongPurpose.status).toBe(400);
          expect(yield* json(wrongPurpose)).toEqual({ status: "invalid" });

          const missing = yield* postJson("/internal/web/leads/unsubscribe", {
            token: fixture.unsubscribe,
          });
          expect(missing.status).toBe(400);
          expect(yield* json(missing)).toEqual({ status: "invalid" });

          const first = yield* postJson("/internal/web/leads/unsubscribe", { token });
          expect(first.status).toBe(200);
          expect(yield* json(first)).toEqual({ status: "unsubscribed" });
          expect(first.headers.get("cache-control")).toBe("no-store");
          expect(Option.getOrThrow(yield* (yield* Leads).get(lead.id)).unsubscribed_at).toBe(
            FIXTURE_SIGNED_AT,
          );

          const second = yield* postJson("/internal/web/leads/unsubscribe", { token });
          expect(second.status).toBe(200);
          expect(yield* json(second)).toEqual({ status: "unsubscribed" });

          yield* seedFixtureLead(false);
          const legacy = yield* postJson("/internal/web/leads/unsubscribe", {
            token: fixture.unsubscribe,
          });
          expect(legacy.status).toBe(200);
          expect(yield* json(legacy)).toEqual({ status: "unsubscribed" });
          expect(
            Option.getOrThrow(yield* (yield* Leads).get(FIXTURE_LEAD_ID)).unsubscribed_at,
          ).toBe(FIXTURE_SIGNED_AT);

          yield* TestClock.setTime(FIXTURE_SIGNED_AT + UNSUBSCRIBE_AGE_MS + 1);
          const expired = yield* postJson("/internal/web/leads/unsubscribe", { token });
          expect(expired.status).toBe(400);
          expect(yield* json(expired)).toEqual({ status: "invalid" });
        }),
      ),
  );
});

describe("lead action service failures", () => {
  it.effect("returns 503 unavailable when signing keys are not configured", () =>
    run(
      () =>
        Effect.gen(function* () {
          for (const action of ["verify", "unsubscribe"]) {
            const response = yield* postJson(`/internal/web/leads/${action}`, {
              token: "anything",
            });
            expect(response.status).toBe(503);
            expect(yield* json(response)).toEqual({ status: "unavailable" });
            expect(response.headers.get("cache-control")).toBe("no-store");
          }
        }),
      { configured: false },
    ),
  );

  it.effect(
    "returns 503 unavailable on database failures without falling back to legacy verify",
    () =>
      Effect.gen(function* () {
        const legacyCalls = yield* Ref.make(0);
        const dbDown = new DatabaseError({ operation: "leads.test", message: "d1 down" });
        const brokenLeads = Layer.succeed(Leads, {
          findOrCreate: () => Effect.fail(dbDown),
          get: () => Effect.fail(dbDown),
          getByEmail: () => Effect.fail(dbDown),
          verifyRequest: () => Effect.fail(dbDown),
          markVerified: () =>
            Ref.update(legacyCalls, (n) => n + 1).pipe(Effect.andThen(Effect.fail(dbDown))),
          unsubscribe: () => Effect.fail(dbDown),
        });

        yield* run(
          () =>
            Effect.gen(function* () {
              yield* TestClock.setTime(FIXTURE_SIGNED_AT);
              const links = yield* LeadLinks;
              const verifyToken = yield* links.issue({
                purpose: "verify",
                leadId: FIXTURE_LEAD_ID,
                requestId: FIXTURE_REQUEST_ID,
              });
              const unsubscribeToken = yield* links.issue({
                purpose: "unsubscribe",
                leadId: FIXTURE_LEAD_ID,
              });

              const verifyRes = yield* postJson("/internal/web/leads/verify", {
                token: verifyToken,
              });
              expect(verifyRes.status).toBe(503);
              expect(yield* json(verifyRes)).toEqual({ status: "unavailable" });
              expect(yield* Ref.get(legacyCalls)).toBe(0);

              const legacyRes = yield* postJson("/internal/web/leads/verify", {
                token: fixture.verification,
              });
              expect(legacyRes.status).toBe(503);
              expect(yield* json(legacyRes)).toEqual({ status: "unavailable" });
              expect(yield* Ref.get(legacyCalls)).toBe(1);

              const unsubRes = yield* postJson("/internal/web/leads/unsubscribe", {
                token: unsubscribeToken,
              });
              expect(unsubRes.status).toBe(503);
              expect(yield* json(unsubRes)).toEqual({ status: "unavailable" });
            }),
          { leadsOverride: brokenLeads },
        );
      }),
  );
});

describe("lead action rate limits", () => {
  it.effect("limits verify to 100 requests per IP per hour while leaving unsubscribe exempt", () =>
    run(() =>
      Effect.gen(function* () {
        yield* TestClock.setTime(10_000);
        const { lead } = yield* seedPendingRequest("quota.example", "quota@example.com");
        const unsubscribeToken = yield* (yield* LeadLinks).issue({
          purpose: "unsubscribe",
          leadId: lead.id,
        });
        const ip = "192.0.2.88";

        for (let index = 0; index < 100; index += 1) {
          const response = yield* postJson("/internal/web/leads/verify", { token: "invalid" }, ip);
          expect(response.status).toBe(400);
        }

        const limited = yield* postJson("/internal/web/leads/verify", { token: "invalid" }, ip);
        expect(limited.status).toBe(429);
        expect(limited.headers.get("retry-after")).not.toBeNull();
        expect(limited.headers.get("cache-control")).toBe("no-store");

        const oneClick = yield* postJson(
          "/internal/web/leads/unsubscribe",
          { token: unsubscribeToken },
          ip,
        );
        expect(oneClick.status).toBe(200);
        expect(yield* json(oneClick)).toEqual({ status: "unsubscribed" });
      }),
    ),
  );
});
