import { describe, expect, it } from "@effect/vitest";
import { ScanDocumentError } from "@isagentready/db/Errors";
import { Leads } from "@isagentready/db/Leads";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { LeadMailContent } from "@isagentready/leads/Jobs";
import { LeadLinks } from "@isagentready/leads/Links";
import { Mailer, MailFailed, type OutgoingEmail } from "@isagentready/mail/Mailer";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import { TestClock } from "effect/testing";
import { WorkflowEngine } from "effect/workflow";
import { DownloadSecrets } from "../src/rendering/services.ts";
import { leadMailContentLayer } from "../src/reportMail/content.ts";
import { LeadMailWorkflow, runLeadMail } from "../src/reportMail/workflow.ts";
import { pendingScan, website } from "../../../packages/db/test/support/fixtures.ts";
import { withDatabase } from "../../../packages/db/test/support/layers.ts";

it.live("retries a lost provider response with the originally prepared report", () =>
  Effect.gen(function* () {
    const lead = (yield* (yield* Leads).findOrCreate({ email: "reader@example.com" })).lead;
    const scans = yield* Scanning;
    const scan = yield* pendingScan((yield* website("reports.example")).id);
    const request = yield* scans.requestReport({ leadId: lead.id, scanId: scan.id, locale: "nl" });
    yield* scans.completeReportRequest(request.id, { filePath: "ready.pdf", fileSizeBytes: 10 });
    const issuedAt = yield* Clock.currentTimeMillis;
    const sent = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    const downloads = yield* Ref.make(0);
    const content = Layer.succeed(LeadMailContent, {
      origin: "https://reports.example",
      report: (_report, locale) =>
        Effect.map(
          Ref.updateAndGet(downloads, (n) => n + 1),
          (signature) => ({
            domain: "reports.example",
            score: 85,
            grade: "A",
            tone: "success",
            downloadPath: `/${locale}/reports/signed-${signature}`,
          }),
        ),
    });
    const sender = Layer.succeed(Mailer, {
      send: (email) =>
        Effect.flatMap(
          Ref.updateAndGet(sent, (messages) => [...messages, email]),
          (attempts) =>
            attempts.length === 1
              ? Effect.fail(new MailFailed({ reason: "timeout" }))
              : Effect.void,
        ),
    });
    const message = {
      kind: "ready",
      requestId: request.id,
      leadId: lead.id,
      locale: "nl",
      issuedAt,
    } as const;
    const delivery = yield* LeadMailWorkflow.execute(message).pipe(
      Effect.provide(
        LeadMailWorkflow.toLayer(runLeadMail).pipe(Layer.provide(Layer.merge(content, sender))),
      ),
      Effect.result,
    );
    expect(delivery._tag).toBe("Success");
    const attempts = yield* Ref.get(sent);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[1]?.text).toContain("https://reports.example/nl/reports/signed-1");
    expect(attempts[1]?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(attempts[1]?.idempotencyKey).toBe(`lead:report:${request.id}:${issuedAt}:nl`);
    expect(yield* Ref.get(downloads)).toBe(1);
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        WorkflowEngine.layerMemory,
        withDatabase(Layer.merge(Leads.layer, Scanning.layer)),
        LeadLinks.layer(
          { keys: [{ id: "fixture", secret: new Uint8Array(32).fill(89) }] },
          Redacted.make("test-only-secret-key-base-0123456789012345678901234567890123456789"),
        ),
      ),
    ),
  ),
);

describe("lead mail workflow error paths and verification kind", () => {
  const baseLayer = Layer.mergeAll(
    WorkflowEngine.layerMemory,
    withDatabase(Layer.mergeAll(Leads.layer, Scanning.layer)),
    LeadLinks.layer(
      { keys: [{ id: "fixture", secret: new Uint8Array(32).fill(89) }] },
      Redacted.make("test-only-secret-key-base-0123456789012345678901234567890123456789"),
    ),
  );

  it.effect(
    "sends a verification e-mail without loading report content, skips mismatched locale, and stops on rejected",
    () =>
      Effect.gen(function* () {
        const lead = (yield* (yield* Leads).findOrCreate({ email: "verify@example.com" })).lead;
        const scans = yield* Scanning;
        const scan = yield* pendingScan((yield* website("verify.example")).id);
        const request = yield* scans.requestReport({
          leadId: lead.id,
          scanId: scan.id,
          locale: "nl",
        });
        const issuedAt = yield* Clock.currentTimeMillis;
        const sent = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
        const reportCalls = yield* Ref.make(0);
        const content = Layer.succeed(LeadMailContent, {
          origin: "https://reports.example",
          report: () =>
            Ref.update(reportCalls, (n) => n + 1).pipe(
              Effect.andThen(Effect.fail(new MailFailed({ reason: "failed" }))),
            ),
        });
        const okSender = Layer.succeed(Mailer, {
          send: (email) => Ref.update(sent, (all) => [...all, email]),
        });

        const ok = yield* LeadMailWorkflow.execute({
          kind: "verification",
          requestId: request.id,
          leadId: lead.id,
          locale: "nl",
          issuedAt,
        }).pipe(
          Effect.provide(
            LeadMailWorkflow.toLayer(runLeadMail).pipe(
              Layer.provide(Layer.merge(content, okSender)),
            ),
          ),
          Effect.result,
        );
        expect(Result.isSuccess(ok)).toBe(true);
        const delivered = yield* Ref.get(sent);
        expect(delivered).toHaveLength(1);
        expect(delivered[0]?.text).toContain("https://reports.example/nl/verify/l1.");
        expect(yield* Ref.get(reportCalls)).toBe(0);

        const rejectedAttempts = yield* Ref.make(0);
        const rejectingSender = Layer.succeed(Mailer, {
          send: () =>
            Ref.update(rejectedAttempts, (n) => n + 1).pipe(
              Effect.andThen(Effect.fail(new MailFailed({ reason: "rejected" }))),
            ),
        });
        const future = yield* LeadMailWorkflow.execute({
          kind: "verification",
          requestId: request.id,
          leadId: lead.id,
          locale: "nl",
          issuedAt: issuedAt + 1,
        }).pipe(
          Effect.provide(
            LeadMailWorkflow.toLayer(runLeadMail).pipe(
              Layer.provide(Layer.merge(content, rejectingSender)),
            ),
          ),
          Effect.result,
        );
        expect(Result.isFailure(future)).toBe(true);
        if (Result.isFailure(future)) {
          expect(future.failure._tag).toBe("@isagentready/leads/InvalidMailJob");
        }
        expect(yield* Ref.get(rejectedAttempts)).toBe(0);

        yield* TestClock.adjust(10);
        // Mismatched locale is skipped cleanly without calling the mail provider.
        const wrongLocale = yield* LeadMailWorkflow.execute({
          kind: "verification",
          requestId: request.id,
          leadId: lead.id,
          locale: "en",
          issuedAt: issuedAt + 10,
        }).pipe(
          Effect.provide(
            LeadMailWorkflow.toLayer(runLeadMail).pipe(
              Layer.provide(Layer.merge(content, rejectingSender)),
            ),
          ),
          Effect.result,
        );
        expect(Result.isSuccess(wrongLocale)).toBe(true);
        expect(yield* Ref.get(rejectedAttempts)).toBe(0);

        const rejected = yield* LeadMailWorkflow.execute({
          kind: "verification",
          requestId: request.id,
          leadId: lead.id,
          locale: "nl",
          issuedAt: issuedAt + 10,
        }).pipe(
          Effect.provide(
            LeadMailWorkflow.toLayer(runLeadMail).pipe(
              Layer.provide(Layer.merge(content, rejectingSender)),
            ),
          ),
          Effect.result,
        );
        expect(Result.isFailure(rejected)).toBe(true);
        if (Result.isFailure(rejected)) {
          expect(rejected.failure).toEqual(new MailFailed({ reason: "rejected" }));
        }
        expect(yield* Ref.get(rejectedAttempts)).toBe(1);
      }).pipe(Effect.provide(baseLayer)),
  );

  it.effect(
    "maps missing download secrets, missing scan document, and storage errors in content",
    () =>
      Effect.gen(function* () {
        const lead = (yield* (yield* Leads).findOrCreate({ email: "content@example.com" })).lead;
        const scans = yield* Scanning;
        const scan = yield* pendingScan((yield* website("content.example")).id);
        const request = yield* scans.requestReport({
          leadId: lead.id,
          scanId: scan.id,
          locale: "en",
        });
        yield* scans.completeReportRequest(request.id, {
          filePath: "ready.pdf",
          fileSizeBytes: 10,
        });
        const report = yield* scans.getReportForScanAndLead(scan.id, lead.id);
        expect(report._tag).toBe("Some");
        if (report._tag !== "Some") return;

        const noSecret = yield* Effect.flatMap(LeadMailContent, (service) =>
          service.report(report.value, "en"),
        ).pipe(
          Effect.provide(
            leadMailContentLayer("https://reports.example").pipe(
              Layer.provide(
                Layer.merge(Layer.succeed(DownloadSecrets, []), ScanDocumentStore.memory),
              ),
            ),
          ),
          Effect.result,
        );
        expect(Result.isFailure(noSecret)).toBe(true);
        if (Result.isFailure(noSecret)) {
          expect(noSecret.failure).toEqual(new MailFailed({ reason: "unavailable" }));
        }

        const secret = "test-download-secret-0123456789abcdef";
        const noDocument = yield* Effect.flatMap(LeadMailContent, (service) =>
          service.report(report.value, "en"),
        ).pipe(
          Effect.provide(
            leadMailContentLayer("https://reports.example").pipe(
              Layer.provide(
                Layer.merge(Layer.succeed(DownloadSecrets, [secret]), ScanDocumentStore.memory),
              ),
            ),
          ),
          Effect.result,
        );
        expect(Result.isFailure(noDocument)).toBe(true);
        if (Result.isFailure(noDocument)) {
          expect(noDocument.failure).toEqual(new MailFailed({ reason: "failed" }));
        }

        // A completed scan whose R2 read fails with a storage error maps to retryable `unavailable`.
        yield* scans.markRunning(scan.id);
        yield* scans.completeScan({
          scanId: scan.id,
          overallScore: 80,
          letterGrade: "A",
          stableCoreScore: 80,
          categories: [],
          ranking: {
            overallScore: 80,
            letterGrade: "A",
            profileResults: null,
            v1ProfileResults: null,
            projectionVersion: 2,
          },
          documentSha256: new Uint8Array(32).fill(1),
        });
        const failingStore = Layer.succeed(ScanDocumentStore, {
          put: () =>
            Effect.fail(
              new ScanDocumentError({ scanId: scan.id, reason: "storage", message: "r2" }),
            ),
          putText: () =>
            Effect.fail(
              new ScanDocumentError({ scanId: scan.id, reason: "storage", message: "r2" }),
            ),
          get: () =>
            Effect.fail(
              new ScanDocumentError({ scanId: scan.id, reason: "storage", message: "r2" }),
            ),
        });
        const storageFail = yield* Effect.flatMap(LeadMailContent, (service) =>
          service.report(report.value, "en"),
        ).pipe(
          Effect.provide(
            leadMailContentLayer("https://reports.example").pipe(
              Layer.provide(Layer.merge(Layer.succeed(DownloadSecrets, [secret]), failingStore)),
            ),
          ),
          Effect.result,
        );
        expect(Result.isFailure(storageFail)).toBe(true);
        if (Result.isFailure(storageFail)) {
          expect(storageFail.failure).toEqual(new MailFailed({ reason: "unavailable" }));
        }
      }).pipe(Effect.provide(baseLayer)),
  );
});
