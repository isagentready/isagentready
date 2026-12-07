/**
 * The Stripe webhook: `POST /billing/site-audits/webhook`. Port of
 * `SiteAuditWebhookController` and `SiteAuditBodyReader`.
 *
 * The Worker answers this path before the request frame, so no parser,
 * quota or other middleware reads the body first. The handler:
 *
 * 1. refuses a body over 262 144 bytes before it reads the body, from the
 *    `content-length` header, and again while it reads the stream;
 * 2. gives the raw bytes and the `Stripe-Signature` header to
 *    `handleWebhook`, which checks the HMAC in constant time, the
 *    timestamp tolerance (300 seconds) and every configured secret;
 * 3. applies the event once: the event id insert and the state change are
 *    one D1 batch;
 * 4. starts the audit workflow of a new paid run, and answers at once. The
 *    crawl runs in the workflow.
 *
 * No log line or error holds the body, the signature or a secret.
 */
import type { SiteAuditRunRow } from "@isagentready/db/Rows";
import type { SiteAudits } from "@isagentready/db/SiteAudits";
import { handleWebhook } from "@isagentready/site-audits/orders";
import type { SiteAuditSettings } from "@isagentready/site-audits/settings";
import { maxWebhookBodyBytes } from "@isagentready/site-audits/stripe";
import { readBody } from "../http/frame/body.ts";
import { workflowStart } from "@isagentready/site-audits/runs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/** The path of the webhook. Stripe calls the same URL as in Phoenix. */
export const WEBHOOK_PATH = "/billing/site-audits/webhook";

/** Starts the audit workflow of a run. A failure only logs: the stale-audit sweep starts it later. */
export class AuditWorkflows extends Context.Service<
  AuditWorkflows,
  {
    /** The first instance of an attempt. A second start with the same id changes nothing. */
    readonly start: (run: SiteAuditRunRow) => Effect.Effect<void>;
    /** A new instance of the attempt, for a run whose workflow ended. */
    readonly restart: (run: SiteAuditRunRow, now: number) => Effect.Effect<void>;
  }
>()("@isagentready/api/AuditWorkflows") {}

const json = (status: number, body: Readonly<Record<string, unknown>>) =>
  HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  });

const tooLarge = json(413, { error: "invalid_event" });

/** The body bytes up to the limit, or `undefined` for a larger body. */
const readLimited = (
  request: HttpServerRequest.HttpServerRequest,
): Effect.Effect<Uint8Array | undefined> =>
  readBody(request, maxWebhookBodyBytes).pipe(Effect.orElseSucceed(() => undefined));

/** The answer of the webhook. `POST` only. */
export const webhookResponse: Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | SiteAuditSettings | SiteAudits | AuditWorkflows
> = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.method !== "POST") {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }
  const body = yield* readLimited(request);
  if (body === undefined) {
    return tooLarge;
  }
  const outcome = yield* Effect.result(
    handleWebhook(body, request.headers["stripe-signature"] ?? ""),
  );
  if (outcome._tag === "Failure") {
    const error = outcome.failure;
    switch (error._tag) {
      case "@isagentready/site-audits/AuditsUnavailable":
        return json(503, { error: "unavailable" });
      case "@isagentready/site-audits/InvalidSignature":
      case "@isagentready/site-audits/PaymentMismatch":
        yield* Effect.logWarning("Site audit webhook refused").pipe(
          Effect.annotateLogs({ reason: error._tag }),
        );
        return json(400, { error: "invalid_event" });
      default:
        // A D1 failure: Stripe delivers the event again.
        yield* Effect.logError("Site audit webhook failed").pipe(
          Effect.annotateLogs({ reason: error._tag }),
        );
        return json(500, { error: "unavailable" });
    }
  }
  const { startRun } = outcome.success;
  if (startRun !== null) {
    yield* (yield* AuditWorkflows).start(startRun);
  }
  return json(200, { received: true });
});

/** The payload of a restart: the attempt of `startPayload` with a new instance id. */
export const restartPayload = (
  run: SiteAuditRunRow,
  now: number,
): ReturnType<typeof startPayload> => {
  const payload = startPayload(run);
  return { ...payload, instanceId: `${payload.instanceId}-r${now}` };
};

/** The instance of the workflow that starts the next attempt of a run. */
export const startPayload = (
  run: SiteAuditRunRow,
): {
  readonly runId: string;
  readonly generation: number;
  readonly attempt: number;
  readonly instanceId: string;
} => {
  const start = workflowStart(run);
  return {
    runId: run.id,
    generation: run.generation,
    attempt: start.attempt,
    instanceId: start.instanceId,
  };
};
