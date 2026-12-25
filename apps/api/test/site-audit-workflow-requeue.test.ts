import { describe, expect, it } from "@effect/vitest";
import { SiteAudits } from "@isagentready/db/SiteAudits";
import { ownerHash } from "@isagentready/site-audits/access";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import { WorkflowEngine } from "effect/workflow";
import { AuditRunnerGateway } from "../src/siteAudits/engine.ts";
import { startPayload } from "../src/siteAudits/webhook.ts";
import {
  AuditAdmission,
  AuditPipelineConfig,
  type AuditPipelineSettings,
  AuditWorkflow,
  auditPipeline,
  defaultAuditPipelineSettings,
} from "../src/siteAudits/workflow.ts";
import { baseAuditServices, makeAuditRecorder } from "./support/siteAudits.ts";

const settings: AuditPipelineSettings = {
  ...defaultAuditPipelineSettings,
  queuePollMs: 5,
  maxQueueWaitMs: 50,
  notReadyDelayMs: 5,
};

describe("AuditWorkflow requeue admission", () => {
  it.live("re-acquires a slot with a fresh activity name instead of replaying admit/0", () =>
    Effect.flatMap(makeAuditRecorder, (recorder) =>
      Effect.gen(function* () {
        const audits = yield* SiteAudits;
        const order = yield* audits.createOrder({
          url: "https://example.com/",
          ownerHash: yield* ownerHash(Str.repeat("b", 48)),
          plan: "standard",
          amountCents: 3900,
          currency: "eur",
          maxPages: 100,
        });
        yield* audits.attachCheckout(order.id, `cs_${order.id}`, "https://checkout.stripe.com/c/1");
        const event = yield* audits.applyEvent({
          kind: "paid",
          eventId: `evt_${order.id}`,
          checkoutId: `cs_${order.id}`,
          paymentIntentId: `pi_${order.id}`,
        });
        const run = Option.getOrThrow(event.run);

        const initialAcquires = yield* Ref.make(0);
        const requeueAcquires = yield* Ref.make(0);
        const stepAcquires = yield* Ref.make(0);

        const admission = Layer.succeed(AuditAdmission, {
          acquire: (_attempt, _policy, resume) =>
            Effect.gen(function* () {
              if (!resume) {
                const seen = yield* Ref.getAndUpdate(initialAcquires, (n) => n + 1);
                if (seen === 0) {
                  return { _tag: "Granted" as const };
                }
                yield* Ref.update(requeueAcquires, (n) => n + 1);
                return { _tag: "Full" as const };
              }
              const stepSeen = yield* Ref.getAndUpdate(stepAcquires, (n) => n + 1);
              // Bound the loop on buggy code so the test fails instead of hanging.
              return stepSeen >= 5 ? { _tag: "Inactive" as const } : { _tag: "Full" as const };
            }),
          release: () => Effect.void,
          holds: () => Effect.succeed(false),
          place: () => Effect.succeed(null),
        });

        const gateway = Layer.succeed(AuditRunnerGateway, {
          runStep: () => Effect.die("gateway should not run when admission is full"),
          stop: () => Effect.void,
        });

        yield* AuditWorkflow.execute(startPayload(run)).pipe(
          Effect.provide(
            AuditWorkflow.toLayer(auditPipeline).pipe(
              Layer.provide(Layer.merge(gateway, admission)),
            ),
          ),
          Effect.provideService(AuditPipelineConfig, settings),
        );

        const after = Option.getOrThrow(yield* audits.getRunWithOrder(run.id)).run;
        expect(yield* Ref.get(requeueAcquires)).toBe(1);
        expect(yield* Ref.get(stepAcquires)).toBe(1);
        expect(after.status).toBe("failed");
        expect(after.error).toBe("The audit could not complete. You can retry it.");
      }).pipe(Effect.provide(Layer.merge(baseAuditServices(recorder), WorkflowEngine.layerMemory))),
    ),
  );
});
