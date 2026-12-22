/**
 * The internal endpoints of the site audit pages: checkout, private order
 * access, the access link, the run actions and the exports. Port of the
 * controller cases of `flows_test.exs` and `rate_limit_test.exs`.
 */
import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import { ownerHash } from "@isagentready/site-audits/access";
import { buildReport, toJson } from "@isagentready/site-audits/report";
import { claimAuditRun, ReportStore } from "@isagentready/site-audits/runs";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  type AuditServices,
  auditServices,
  internal,
  makeAuditRecorder,
  readJson,
  serveAudits,
} from "./support/siteAudits.ts";
import { admit } from "../src/scans/admission.ts";

const owner = Str.repeat("a", 43);
const stranger = Str.repeat("z", 43);
const hostileUrl = "https://example.com/=cmd|calc<script>alert(1)</script>";

const encodeJson = (value: unknown): Effect.Effect<string> =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value));

const call = (method: "GET" | "POST", path: string, token?: string, body?: unknown, ip?: string) =>
  Effect.gen(function* () {
    const text = body === undefined ? undefined : yield* encodeJson(body);
    return yield* readJson(
      yield* serveAudits(
        internal(method, path, {
          ...(token === undefined ? {} : { token }),
          ...(text === undefined ? {} : { body: text }),
          ...(ip === undefined ? {} : { ip }),
        }),
      ),
    );
  });

/** A paid order of `owner` with its first run, as after a verified webhook. */
const paidOrder = Effect.gen(function* () {
  const audits = yield* SiteAudits;
  const order = yield* audits.createOrder({
    url: "https://example.com/",
    ownerHash: yield* ownerHash(owner),
    plan: "standard",
    amountCents: 3900,
    currency: "eur",
    maxPages: 100,
  });
  yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/pay/x");
  const event = yield* audits.applyEvent({
    kind: "paid",
    eventId: `evt_${order.id}`,
    checkoutId: `cs_${order.id}`,
    paymentIntentId: `pi_${order.id}`,
  });
  return { order, run: Option.getOrThrow(event.run) };
});

/** Completes the first run with a stored report that holds hostile values. */
const completeRun = (runId: string) =>
  Effect.gen(function* () {
    yield* claimAuditRun(runId, 1, 0);
    const report = buildReport({
      target: "https://example.com/",
      requested: "https://example.com/",
      pages: [
        {
          url: hostileUrl,
          status: "completed",
          overall_score: 60,
          letter_grade: "C",
          surfaces: [],
          categories: [
            {
              category: "semantics",
              score: 60,
              checkpoints: [
                {
                  id: "3.2",
                  name: "Headings",
                  status: "fail",
                  score: 0,
                  max_score: 1,
                  score_role: null,
                  details: '=HYPERLINK("http://evil.example")',
                  details_bindings: null,
                  recommendation: "Fix the headings",
                  recommendation_bindings: null,
                  why: null,
                  code_example: null,
                  references: [
                    { title: "Script", url: "javascript:alert(1)" },
                    { title: "Guide", url: "https://example.org/guide" },
                  ],
                },
              ],
            },
          ],
          error: null,
        },
      ],
      coverage: {
        scanned: 1,
        failed: 0,
        blocked: 0,
        discovered: 1,
        limit: 100,
        truncated: false,
        reasons: [],
        scope: "Discovered pages",
      },
      version: methodologyVersion,
      auditedAt: "2026-12-02T00:00:00Z",
      infrastructureProbes: [],
    });
    const claim = { generation: 0, attempt: 1 };
    const stored = yield* (yield* ReportStore).putOnce(runId, claim, yield* toJson(report));
    yield* (yield* SiteAudits).finishRun(
      runId,
      { status: "completed", reportSha256: stored.sha256 },
      claim,
    );
  });

const withServices = <A, E>(body: Effect.Effect<A, E, AuditServices>) =>
  Effect.flatMap(makeAuditRecorder, (recorder) =>
    body.pipe(Effect.provide(auditServices(recorder))),
  );

describe("private order access", () => {
  it.effect("gives a stranger, a malformed id and an unknown id the same 404", () =>
    withServices(
      Effect.gen(function* () {
        const { order } = yield* paidOrder;
        const answers = yield* Effect.forEach(
          [
            ["GET", `/orders/${order.id}`, stranger],
            ["GET", `/orders/${order.id}`, undefined],
            ["GET", "/orders/00000000-0000-4000-8000-000000000000", owner],
            ["GET", "/orders/not-a-uuid", owner],
            ["GET", `/orders/${order.id}/state`, stranger],
            ["GET", `/orders/${order.id}/export/json`, stranger],
            ["GET", `/orders/${order.id}/export/pdf`, stranger],
            ["POST", `/orders/${order.id}/access-link`, stranger],
            ["POST", `/orders/${order.id}/recheck`, stranger],
            ["POST", `/orders/${order.id}/retry`, stranger],
            ["POST", `/orders/${order.id}/resume`, stranger],
          ] as const,
          ([method, path, token]) => call(method, path, token),
        );
        for (const answer of answers) {
          expect([answer.status, answer.text]).toEqual([404, '{"error":"not_found"}']);
        }
        const own = yield* call("GET", `/orders/${order.id}`, owner);
        expect(own.status).toBe(200);
        expect(own.headers.get("cache-control")).toBe("private, no-store");
      }),
    ),
  );

  it.effect("exchanges an access link once for a grant of its own order", () =>
    withServices(
      Effect.gen(function* () {
        const first = yield* paidOrder;
        const second = yield* paidOrder;
        const link = yield* call("POST", `/orders/${first.order.id}/access-link`, owner);
        const token = String(Reflect.get(Object(link.body), "token"));
        // The link token alone opens nothing.
        expect((yield* call("GET", `/orders/${first.order.id}`, token)).status).toBe(404);
        const redeemed = yield* call("POST", "/access", undefined, { token });
        expect(Reflect.get(Object(redeemed.body), "orderId")).toBe(first.order.id);
        const grant = String(Reflect.get(Object(redeemed.body), "grant"));
        expect(grant).not.toBe(token);
        expect((yield* call("GET", `/orders/${first.order.id}`, grant)).status).toBe(200);
        expect((yield* call("GET", `/orders/${second.order.id}`, grant)).status).toBe(404);
        // A second exchange is refused.
        expect((yield* call("POST", "/access", undefined, { token })).status).toBe(404);
        const forged = `${Str.slice(token, 0, -2)}xx`;
        expect((yield* call("POST", "/access", undefined, { token: forged })).status).toBe(404);
        expect((yield* call("POST", "/access", undefined, { token: "invalid" })).status).toBe(404);
      }),
    ),
  );

  it.effect("writes no access link and no grant to a log line", () =>
    Effect.gen(function* () {
      const lines: Array<string> = [];
      const capture = Logger.layer([
        Logger.make((options) => {
          lines.push(`${String(options.message)} ${Cause.pretty(options.cause)}`);
        }),
      ]);
      const recorder = yield* makeAuditRecorder;
      const secrets = yield* Effect.gen(function* () {
        const { order } = yield* paidOrder;
        const link = yield* call("POST", `/orders/${order.id}/access-link`, owner);
        const token = String(Reflect.get(Object(link.body), "token"));
        const redeemed = yield* call("POST", "/access", undefined, { token });
        yield* call("POST", "/access", undefined, { token });
        const grant = String(Reflect.get(Object(redeemed.body), "grant"));
        yield* call("GET", `/orders/${order.id}`, grant);
        return [token, grant, owner];
      }).pipe(Effect.provide(Layer.merge(auditServices(recorder), capture)));
      expect(lines.length).toBeGreaterThan(0);
      for (const secret of secrets) {
        expect(Arr.filter(lines, (line) => Str.includes(secret)(line))).toEqual([]);
      }
    }),
  );

  it.effect("limits the access link attempts per client address", () =>
    withServices(
      Effect.gen(function* () {
        for (let index = 0; index < 100; index += 1) {
          yield* call("POST", "/access", undefined, { token: "x" }, "198.51.100.7");
        }
        const limited = yield* call("POST", "/access", undefined, { token: "x" }, "198.51.100.7");
        expect(limited.status).toBe(429);
        expect(limited.headers.get("retry-after")).not.toBeNull();
      }),
    ),
  );
});

describe("checkout", () => {
  it.effect("creates a pending order and refuses a private destination", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const ok = yield* call("POST", "/checkout", owner, {
          url: "https://example.com/",
          plan: "standard",
          locale: "nl",
        });
        expect(ok.status).toBe(200);
        expect(String(Reflect.get(Object(ok.body), "checkoutUrl"))).toMatch(
          /^https:\/\/checkout\.stripe\.com\//,
        );
        const refused = yield* call("POST", "/checkout", owner, {
          url: "https://private.example/",
          plan: "standard",
          locale: "en",
        });
        const badPlan = yield* call("POST", "/checkout", owner, {
          url: "https://example.com/",
          plan: "free",
          locale: "en",
        });
        const shortToken = yield* call("POST", "/checkout", "short", {
          url: "https://example.com/",
          plan: "standard",
          locale: "en",
        });
        expect([refused.status, badPlan.status, shortToken.status]).toEqual([422, 422, 422]);
        expect((yield* Ref.get(recorder.stripeCalls)).length).toBe(1);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect("answers 503 when checkout is off and limits attempts per address", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      const body = { url: "https://example.com/", plan: "standard", locale: "en" };
      yield* Effect.gen(function* () {
        expect((yield* call("POST", "/checkout", owner, body)).status).toBe(503);
        const offer = yield* call("GET", "/offer");
        expect(Reflect.get(Object(offer.body), "available")).toBe(false);
      }).pipe(Effect.provide(auditServices(recorder, { enabled: false })));
      const limited = yield* Effect.gen(function* () {
        for (let index = 0; index < 20; index += 1) {
          yield* call("POST", "/checkout", owner, body, "198.51.100.9");
        }
        return yield* call("POST", "/checkout", owner, body, "198.51.100.9");
      }).pipe(Effect.provide(auditServices(yield* makeAuditRecorder)));
      expect(limited.status).toBe(429);
    }),
  );
});

describe("the run actions and the exports", () => {
  it.effect("allows one recheck after completion and serves the exports to the owner", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const { order, run } = yield* paidOrder;
        const early = yield* call("POST", `/orders/${order.id}/recheck`, owner);
        expect([early.status, early.body]).toEqual([409, { error: "initial_not_completed" }]);
        expect((yield* call("GET", `/orders/${order.id}/export/json`, owner)).status).toBe(404);
        yield* completeRun(run.id);

        const json = yield* call("GET", `/orders/${order.id}/export/json`, owner);
        expect(json.status).toBe(200);
        expect(json.headers.get("content-disposition")).toBe(
          `attachment; filename="site-audit-${order.id}.json"`,
        );
        expect(Reflect.get(Object(json.body), "target_url")).toBe("https://example.com/");
        const html = yield* call("GET", `/orders/${order.id}/export/html`, owner);
        expect(html.headers.get("content-security-policy")).toContain("default-src 'none'");
        expect(html.text).not.toContain("<script>alert(1)</script>");
        expect(html.text).not.toContain('href="javascript:');
        const markdown = yield* call("GET", `/orders/${order.id}/export/md`, owner);
        expect(markdown.text).toContain("` =HYPERLINK(");
        const pdf = yield* call("GET", `/orders/${order.id}/export/pdf`, owner);
        expect([pdf.status, pdf.headers.get("content-type"), Str.slice(0, 5)(pdf.text)]).toEqual([
          200,
          "application/pdf",
          "%PDF-",
        ]);
        expect(pdf.headers.get("content-disposition")).toBe(
          `attachment; filename="site-audit-${order.id}.pdf"`,
        );
        // The second download serves the stored PDF: one print for one report.
        expect((yield* call("GET", `/orders/${order.id}/export/pdf`, owner)).status).toBe(200);
        const prints = yield* Ref.get(recorder.render.prints);
        expect(prints.length).toBe(1);
        // The printer has no margin; the report gets the page margin of a Chrome print, as in Phoenix.
        expect(prints[0]).toContain("@page { margin: 0.4in; }</style></head>");
        expect([...recorder.render.objects.keys()]).toEqual([`site-audits/${run.id}/0.pdf`]);
        expect((yield* call("GET", `/orders/${order.id}/export/csv`, owner)).status).toBe(404);

        const view = yield* call("GET", `/orders/${order.id}`, owner);
        const report = Reflect.get(Object(view.body), "report");
        const finding = Reflect.get(Object(Reflect.get(Object(report), "coreFindings")), 0);
        expect(Reflect.get(Object(finding), "references")).toEqual([
          { title: "Guide", url: "https://example.org/guide" },
        ]);
        expect(Reflect.get(Object(view.body), "recheckUntil")).toBeTypeOf("number");

        const recheck = yield* call("POST", `/orders/${order.id}/recheck`, owner);
        expect(recheck.status).toBe(200);
        const again = yield* call("POST", `/orders/${order.id}/recheck`, owner);
        expect([again.status, again.body]).toEqual([409, { error: "recheck_used" }]);
        const started = yield* Ref.get(recorder.started);
        expect(Arr.map(started, (value) => value.sequence)).toEqual([2]);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect(
    "answers 503 with a retry time when the render gate is full, and when a print fails",
    () =>
      Effect.gen(function* () {
        const recorder = yield* makeAuditRecorder;
        yield* Effect.gen(function* () {
          const { order, run } = yield* paidOrder;
          yield* completeRun(run.id);
          yield* Ref.set(recorder.render.gate, {
            slots: { a: Number.MAX_SAFE_INTEGER, b: Number.MAX_SAFE_INTEGER },
            day: "",
            counted: [],
          });
          const busy = yield* call("GET", `/orders/${order.id}/export/pdf`, owner);
          expect([busy.status, busy.body]).toEqual([503, { error: "pdf_busy" }]);
          expect(Number(busy.headers.get("retry-after"))).toBeGreaterThan(0);

          yield* Ref.set(recorder.render.gate, { slots: {}, day: "", counted: [] });
          yield* Ref.set(recorder.render.script, ["fail"]);
          const failed = yield* call("GET", `/orders/${order.id}/export/pdf`, owner);
          expect([failed.status, failed.body]).toEqual([503, { error: "pdf_unavailable" }]);
          expect(failed.headers.get("retry-after")).toBeNull();
          expect(recorder.render.objects.size).toBe(0);
        }).pipe(Effect.provide(auditServices(recorder)));
      }),
  );

  it.effect("shows the place of a queued run in the audit queue", () =>
    Effect.gen(function* () {
      const recorder = yield* makeAuditRecorder;
      yield* Effect.gen(function* () {
        const { order, run } = yield* paidOrder;
        const policy = { capacity: 1, leaseMs: 60_000, staleMs: 600_000, maxQueued: 10 };
        const now = yield* Clock.currentTimeMillis;
        yield* Ref.update(recorder.queue, (state) => {
          const running = admit(state, { scanId: "other-run", policy, resume: false, now }).state;
          const ahead = admit(running, { scanId: "ahead-run", policy, resume: false, now }).state;
          return admit(ahead, { scanId: run.id, policy, resume: false, now }).state;
        });
        const view = yield* call("GET", `/orders/${order.id}/state`, owner);
        expect(Reflect.get(Object(view.body), "state")).toBe("queued");
        expect(Reflect.get(Object(view.body), "queuePlace")).toBe(2);
      }).pipe(Effect.provide(auditServices(recorder)));
    }),
  );

  it.effect("resumes only a pending checkout of its owner", () =>
    withServices(
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const pending = yield* audits.createOrder({
          url: "https://example.com/",
          ownerHash: yield* ownerHash(owner),
          plan: "standard",
          amountCents: 3900,
          currency: "eur",
          maxPages: 100,
        });
        yield* audits.attachCheckout(
          pending.id,
          "cs_pending",
          "https://checkout.stripe.com/c/pay/cs_pending",
        );
        const resumed = yield* call("POST", `/orders/${pending.id}/resume`, owner);
        expect(resumed.body).toEqual({
          checkoutUrl: "https://checkout.stripe.com/c/pay/cs_pending",
        });
        const { order } = yield* paidOrder;
        const paid = yield* call("POST", `/orders/${order.id}/resume`, owner);
        expect([paid.status, paid.body]).toEqual([409, { error: "checkout_unavailable" }]);
      }),
    ),
  );
});
