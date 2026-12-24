import * as Str from "effect/String";
import { expect, it } from "@effect/vitest";
import { Leads } from "@isagentready/db/Leads";
import { Scanning } from "@isagentready/db/Scanning";
import { Mailer, MailFailed, type OutgoingEmail } from "@isagentready/mail/Mailer";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import * as Option from "effect/Option";
import phoenix from "./fixtures/phoenix.json" with { type: "json" };
import { TestClock } from "effect/testing";
import { withDatabase } from "../../db/test/support/layers.ts";
import { website, pendingScan } from "../../db/test/support/fixtures.ts";
import { LeadLinks } from "../src/Links.ts";
import { LeadMailContent, prepareLeadMail, deliverLeadMail } from "../src/Jobs.ts";
import { unsubscribe, verifyReportRequest, verifyLegacyEmail } from "../src/Actions.ts";

const services = Layer.mergeAll(
  withDatabase(Layer.merge(Leads.layer, Scanning.layer)),
  LeadLinks.layer(
    { keys: [{ id: "current", secret: new Uint8Array(32).fill(89) }] },
    Redacted.make(Str.repeat(8)("fixture:")),
  ),
  Layer.succeed(LeadMailContent, {
    origin: "https://reports.example",
    report: (report, locale) =>
      Effect.succeed({
        domain: "reports.example",
        score: 85,
        grade: "A",
        tone: "success",
        downloadPath: `/${locale}/reports/${report.id}`,
      }),
  }),
);
/** The recorded e-mail at an index. A missing e-mail fails the test. */
const recorded = (
  messages: Ref.Ref<ReadonlyArray<OutgoingEmail>>,
  index: number,
): Effect.Effect<OutgoingEmail> =>
  Effect.map(Ref.get(messages), (list) => Option.getOrThrow(Arr.get(list, index)));

/** The first group of a pattern in a text, or `undefined`. */
const captureOf = (pattern: RegExp, text: string | undefined): string | undefined =>
  pattern.exec(text ?? "")?.[1];

it.effect("retries the saved report after a provider failure and checks consent again", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(3000);
    const leads = yield* Leads;
    const scans = yield* Scanning;
    const lead = (yield* leads.findOrCreate({ email: "reader@example.com" })).lead;
    const scan = yield* pendingScan((yield* website("reports.example")).id);
    const req = yield* scans.requestReport({ leadId: lead.id, scanId: scan.id, locale: "nl" });
    const input = {
      kind: "verification",
      requestId: req.id,
      leadId: lead.id,
      locale: "nl",
      issuedAt: 3000,
    };
    const messages = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    const verification = yield* prepareLeadMail(input);
    yield* deliverLeadMail(verification).pipe(Effect.provide(Mailer.recording(messages)));
    const mail = yield* recorded(messages, 0);
    expect(mail.idempotencyKey).toBe(`lead:verify:${req.id}:3000:nl`);
    expect(mail.html).toContain("&copy; 1970 IsAgentReady.com");
    const verifyToken = captureOf(/\/nl\/verify\/([^\s]+)/, mail.text);
    expect((yield* verifyReportRequest(verifyToken)).id).toBe(req.id);
    expect(yield* prepareLeadMail({ ...input, locale: "en" })).toBeNull();
    yield* scans.completeReportRequest(req.id, { filePath: "example.pdf", fileSizeBytes: 10 });
    expect(yield* prepareLeadMail(input)).toBeNull();
    expect(yield* Effect.flip(verifyReportRequest(verifyToken))).toMatchObject({
      reason: "invalid",
    });
    const prepared = yield* prepareLeadMail({ ...input, kind: "ready" });
    const preparedEmail = Option.getOrThrow(Option.fromNullishOr(prepared)).email;
    yield* deliverLeadMail(prepared).pipe(
      Effect.provide(Mailer.recording(messages, () => new MailFailed({ reason: "timeout" }))),
      Effect.flip,
    );
    yield* TestClock.adjust(1000);
    yield* deliverLeadMail(prepared).pipe(Effect.provide(Mailer.recording(messages)));
    const delivered = yield* recorded(messages, 1);
    expect(delivered.text).toContain("85/100");
    expect(delivered.idempotencyKey).toBe(preparedEmail.idempotencyKey);
    expect(delivered.idempotencyKey).toBe(`lead:report:${req.id}:3000:nl`);
    expect(delivered).toEqual(preparedEmail);
    const rejected = yield* prepareLeadMail({ ...input, kind: "ready" }).pipe(
      Effect.provideService(LeadMailContent, {
        origin: "https://reports.example",
        report: () =>
          Effect.succeed({
            domain: "reports.example",
            score: null,
            grade: null,
            tone: "neutral",
            downloadPath: "/nl/reports/../other",
          }),
      }),
      Effect.flip,
    );
    expect(rejected._tag).toBe("@isagentready/leads/InvalidMailJob");
    const repeatedReady = yield* prepareLeadMail({ ...input, kind: "ready", issuedAt: 4000 });
    yield* deliverLeadMail(repeatedReady).pipe(Effect.provide(Mailer.recording(messages)));
    expect(yield* Ref.get(messages)).toHaveLength(2);
    yield* TestClock.adjust(60_000);
    const access = yield* prepareLeadMail({ ...input, kind: "access", issuedAt: 64000 });
    yield* deliverLeadMail(access).pipe(Effect.provide(Mailer.recording(messages)));
    expect((yield* recorded(messages, 2)).idempotencyKey).toBe(`lead:report:${req.id}:64000:nl`);
    const optOut = captureOf(/\/unsubscribe\/([^>]+)>/, delivered.headers?.["List-Unsubscribe"]);
    yield* unsubscribe(optOut);
    expect(yield* prepareLeadMail({ ...input, kind: "access", issuedAt: 64000 })).toBeNull();
    yield* deliverLeadMail(prepared).pipe(Effect.provide(Mailer.recording(messages)));
    expect(yield* Ref.get(messages)).toHaveLength(3);
    expect(Option.getOrThrow(yield* leads.get(lead.id)).unsubscribed_at).toBe(64000);
  }).pipe(Effect.provide(services)),
);

it.effect("sends a fresh verification link when the queue delivers the job one day late", () =>
  Effect.gen(function* () {
    const lead = (yield* (yield* Leads).findOrCreate({ email: "delayed@example.com" })).lead;
    const scan = yield* pendingScan((yield* website("delay.example")).id);
    const request = yield* (yield* Scanning).requestReport({
      leadId: lead.id,
      scanId: scan.id,
      locale: "en",
    });
    yield* TestClock.adjust(86_400_000);
    const prepared = yield* prepareLeadMail({
      kind: "verification",
      requestId: request.id,
      leadId: lead.id,
      locale: "en",
      issuedAt: 0,
    });
    const messages = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    yield* deliverLeadMail(prepared).pipe(Effect.provide(Mailer.recording(messages)));
    expect((yield* Ref.get(messages))[0]?.to).toBe("delayed@example.com");
    yield* TestClock.adjust(86_400_000);
    const expired = yield* deliverLeadMail(prepared).pipe(
      Effect.provide(Mailer.recording(messages)),
      Effect.flip,
    );
    expect(expired._tag).toBe("@isagentready/leads/MailWindowExpired");
  }).pipe(Effect.provide(services)),
);

it.effect(
  "rejects a request link on the legacy route and never starts a report for an address-only token",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_798_761_600_000);
      const leads = yield* Leads;
      const result = yield* leads.findOrCreate({ email: "legacy@example.com" });
      const sql = yield* SqlClient.SqlClient;
      const id = "f295849a-846b-42ca-ac2f-f577ce0c4434";
      yield* sql`UPDATE leads SET id = ${id} WHERE id = ${result.lead.id}`;
      expect(yield* Effect.flip(verifyReportRequest(phoenix.verification))).toMatchObject({
        _tag: "@isagentready/leads/LeadLinkRefused",
        reason: "invalid",
      });
      expect(yield* Effect.flip(verifyLegacyEmail(phoenix.request))).toMatchObject({
        reason: "invalid",
      });
      yield* verifyLegacyEmail(phoenix.verification);
      expect(Option.getOrThrow(yield* leads.get(id)).email_verified_at).toBe(1_798_761_600_000);
      yield* TestClock.adjust(86_400_001);
      expect(yield* Effect.flip(verifyReportRequest(phoenix.request))).toMatchObject({
        reason: "expired",
      });
      expect(yield* Effect.flip(verifyLegacyEmail(phoenix.verification))).toMatchObject({
        reason: "expired",
      });
    }).pipe(Effect.provide(services)),
);

it.effect("discards a removed report or request and refuses a future message", () =>
  Effect.gen(function* () {
    const lead = (yield* (yield* Leads).findOrCreate({ email: "missing@example.com" })).lead;
    const scans = yield* Scanning;
    const scan = yield* pendingScan((yield* website("missing.example")).id);
    const request = yield* scans.requestReport({ leadId: lead.id, scanId: scan.id, locale: "en" });
    const input = {
      kind: "ready",
      requestId: request.id,
      leadId: lead.id,
      locale: "en",
      issuedAt: 0,
    };
    yield* scans.completeReportRequest(request.id, { filePath: "example.pdf", fileSizeBytes: 10 });
    const prepared = yield* prepareLeadMail(input);
    expect(prepared?.email.to).toBe("missing@example.com");
    expect(yield* Effect.flip(prepareLeadMail({ ...input, issuedAt: 1 }))).toMatchObject({
      _tag: "@isagentready/leads/InvalidMailJob",
    });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM reports WHERE scan_id=${scan.id}`;
    expect(yield* prepareLeadMail(input)).toBeNull();
    yield* sql`DELETE FROM report_requests WHERE id=${request.id}`;
    const messages = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    yield* deliverLeadMail(prepared).pipe(Effect.provide(Mailer.recording(messages)));
    expect(yield* Ref.get(messages)).toEqual([]);
  }).pipe(Effect.provide(services)),
);

it.effect("discards verification mail when the recipient disappears after the request lookup", () =>
  Effect.gen(function* () {
    const lead = (yield* (yield* Leads).findOrCreate({ email: "removed@example.com" })).lead;
    const scans = yield* Scanning;
    const scan = yield* pendingScan((yield* website("removed.example")).id);
    const request = yield* scans.requestReport({ leadId: lead.id, scanId: scan.id, locale: "en" });
    const sql = yield* SqlClient.SqlClient;
    const message = {
      kind: "verification",
      requestId: request.id,
      leadId: lead.id,
      locale: "en",
      issuedAt: 0,
    };
    expect((yield* prepareLeadMail(message))?.email.to).toBe("removed@example.com");
    const prepared = yield* prepareLeadMail(message).pipe(
      Effect.provideService(Scanning, {
        ...scans,
        getReportRequest: (id) =>
          scans
            .getReportRequest(id)
            .pipe(
              Effect.tap(() => sql`DELETE FROM leads WHERE id = ${lead.id}`.pipe(Effect.orDie)),
            ),
      }),
    );
    expect(prepared).toBeNull();
    expect(yield* scans.getReportRequest(request.id)).toEqual(Option.none());
  }).pipe(Effect.provide(services)),
);

it.effect("checks the recipient again before it sends a verification e-mail", () =>
  Effect.gen(function* () {
    const leads = yield* Leads;
    const scans = yield* Scanning;
    const sql = yield* SqlClient.SqlClient;
    const messages = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    const send = (prepared: Parameters<typeof deliverLeadMail>[0]) =>
      deliverLeadMail(prepared).pipe(Effect.provide(Mailer.recording(messages)));
    const verificationFor = (email: string) =>
      Effect.gen(function* () {
        const lead = (yield* leads.findOrCreate({ email })).lead;
        const scan = yield* pendingScan((yield* website(`${lead.id}.example`)).id);
        const request = yield* scans.requestReport({
          leadId: lead.id,
          scanId: scan.id,
          locale: "en",
        });
        const input = {
          kind: "verification",
          requestId: request.id,
          leadId: lead.id,
          locale: "en",
          issuedAt: 0,
        };
        return { lead, input, prepared: yield* prepareLeadMail(input) };
      });
    const optedOut = yield* verificationFor("opted-out@example.com");
    yield* leads.unsubscribe(optedOut.lead.id);
    yield* send(optedOut.prepared);
    const moved = yield* verificationFor("moved@example.com");
    yield* sql`UPDATE leads SET email = 'new-address@example.com' WHERE id = ${moved.lead.id}`;
    yield* send(moved.prepared);
    expect(yield* Ref.get(messages)).toEqual([]);
    const other = (yield* leads.findOrCreate({ email: "other@example.com" })).lead;
    const fresh = yield* verificationFor("fresh@example.com");
    expect(yield* prepareLeadMail({ ...fresh.input, leadId: other.id })).toBeNull();
    yield* send(null);
    yield* send(fresh.prepared);
    expect(Arr.map(yield* Ref.get(messages), (mail) => mail.to)).toEqual(["fresh@example.com"]);
  }).pipe(Effect.provide(services)),
);

it.effect("refuses a malformed job and a download path outside the report locale", () =>
  Effect.gen(function* () {
    const lead = (yield* (yield* Leads).findOrCreate({ email: "paths@example.com" })).lead;
    const scans = yield* Scanning;
    const scan = yield* pendingScan((yield* website("paths.example")).id);
    const request = yield* scans.requestReport({ leadId: lead.id, scanId: scan.id, locale: "en" });
    yield* scans.completeReportRequest(request.id, { filePath: "example.pdf", fileSizeBytes: 10 });
    const input = {
      kind: "ready",
      requestId: request.id,
      leadId: lead.id,
      locale: "en",
      issuedAt: 0,
    };
    for (const job of [{ ...input, kind: "other" }, { ...input, issuedAt: -1 }, null]) {
      expect((yield* Effect.flip(prepareLeadMail(job)))._tag).toBe(
        "@isagentready/leads/InvalidMailJob",
      );
    }
    for (const downloadPath of [
      "/nl/reports/example",
      "/en/reports/example?next=https://other.example",
      "/en/reports/example/../../other",
      "/en/reports/part/en/reports/example",
    ]) {
      const refused = yield* prepareLeadMail(input).pipe(
        Effect.provideService(LeadMailContent, {
          origin: "https://reports.example",
          report: () =>
            Effect.succeed({
              domain: "paths.example",
              score: 85,
              grade: "A",
              tone: "success",
              downloadPath,
            }),
        }),
        Effect.flip,
      );
      expect(refused._tag).toBe("@isagentready/leads/InvalidMailJob");
    }
  }).pipe(Effect.provide(services)),
);

it.effect("sends a report once, resends access mail, and ends the window after one day", () =>
  Effect.gen(function* () {
    const lead = (yield* (yield* Leads).findOrCreate({ email: "window@example.com" })).lead;
    const scans = yield* Scanning;
    const scan = yield* pendingScan((yield* website("window.example")).id);
    const request = yield* scans.requestReport({ leadId: lead.id, scanId: scan.id, locale: "en" });
    yield* scans.completeReportRequest(request.id, { filePath: "example.pdf", fileSizeBytes: 10 });
    const messages = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    const deliver = (kind: "ready" | "access", issuedAt: number) =>
      Effect.gen(function* () {
        const prepared = yield* prepareLeadMail({
          kind,
          requestId: request.id,
          leadId: lead.id,
          locale: "en",
          issuedAt,
        });
        yield* deliverLeadMail(prepared).pipe(Effect.provide(Mailer.recording(messages)));
        return prepared;
      });
    yield* deliver("ready", 0);
    yield* TestClock.adjust(120_000);
    yield* deliver("ready", 120_000);
    expect(yield* Ref.get(messages)).toHaveLength(1);
    const access = yield* deliver("access", 120_000);
    expect(yield* Ref.get(messages)).toHaveLength(2);
    yield* TestClock.adjust(86_400_001);
    const expired = yield* deliverLeadMail(access).pipe(
      Effect.provide(Mailer.recording(messages)),
      Effect.flip,
    );
    expect(expired._tag).toBe("@isagentready/leads/MailWindowExpired");
  }).pipe(Effect.provide(services)),
);

it.effect("refuses an unsubscribe or a legacy confirmation without a known lead", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_798_761_600_000);
    const links = yield* LeadLinks;
    const unknown = "0d9f7c1e-8a52-4f0e-9a43-5b1c2f6e7d80";
    for (const refused of [
      unsubscribe("not-a-token"),
      unsubscribe(yield* links.issue({ purpose: "unsubscribe", leadId: unknown })),
      verifyLegacyEmail(phoenix.verification),
    ]) {
      expect(yield* Effect.flip(refused)).toMatchObject({
        _tag: "@isagentready/leads/LeadLinkRefused",
        reason: "invalid",
      });
    }
  }).pipe(Effect.provide(services)),
);
