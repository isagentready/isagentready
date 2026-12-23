/**
 * The sweep of alert deliveries that a worker claimed and nobody finished:
 * the worker stopped, or the queue lost the message of the next attempt.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import {
  deliverEmail,
  deliverMcpEvent,
  deliverWebhook,
  nextSeenAttempts,
} from "../src/Deliveries.ts";
import { evaluateRun } from "../src/Evaluation.ts";
import { unsentDeliveryMessages } from "../src/Jobs.ts";
import { channels, deliveryId, HOOK, runWithScan } from "./delivery-helpers.ts";
import { DAY, verifiedSite } from "./fixtures.ts";
import { CALLBACK, queuedRegression } from "./mcp-helpers.ts";
import { flowLayer, Harness } from "./support.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

interface Ids {
  readonly email: string;
  readonly webhook: string;
}

/** A regression that waits in an e-mail and a webhook channel. */
const queuedAlert = (domain: string) =>
  Effect.gen(function* () {
    const setup = yield* verifiedSite(domain);
    yield* channels(setup.site.id);
    const run = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
    const evaluated = yield* evaluateRun({ siteId: setup.site.id, runId: run.id });
    return { email: deliveryId(evaluated, "email"), webhook: deliveryId(evaluated, "webhook") };
  });

const sorted = (ids: ReadonlyArray<string>): ReadonlyArray<string> => Arr.sort(ids, Order.String);

/** The ids that the sweep sends again now. */
const swept = Effect.map(unsentDeliveryMessages(), ({ deliveries, mcpDeliveries }) =>
  sorted([...Arr.map(deliveries, ({ id }) => id), ...Arr.map(mcpDeliveries, ({ id }) => id)]),
);

/** A worker claims both deliveries and stops before the send. */
const claimBoth = (ids: Ids) =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    expect(Option.isSome(yield* monitoring.claimDelivery(ids.email, "email"))).toBe(true);
    expect(Option.isSome(yield* monitoring.claimDelivery(ids.webhook, "webhook"))).toBe(true);
  });

describe("A delivery whose worker stopped before the send", () => {
  it.effect("goes out one time through the sweep, 20 minutes after the claim", () =>
    Effect.gen(function* () {
      const ids = yield* queuedAlert("stopped.example.com");
      yield* claimBoth(ids);
      yield* TestClock.adjust(20 * MINUTE - 1);
      expect(yield* swept).toEqual([]);
      yield* TestClock.adjust(1);
      expect(yield* swept).toEqual(sorted([ids.email, ids.webhook]));

      const harness = yield* Harness;
      yield* Ref.set(harness.replies, new Map([[HOOK, [{ status: 200 }]]]));
      const send = Effect.all([deliverEmail(ids.email), deliverWebhook(ids.webhook)]);
      const delivered = { kind: "done", status: "delivered" };
      const final = { kind: "done", status: "final" };
      expect(yield* send).toEqual([delivered, delivered]);
      // A second message of the sweep or a late message of the queue sends nothing.
      expect(yield* send).toEqual([final, final]);
      const keys = Arr.map(yield* Ref.get(harness.mail), (mail) => mail.idempotencyKey);
      expect(keys).toEqual([ids.email]);
      expect(yield* Ref.get(harness.requests)).toHaveLength(1);
      expect(yield* swept).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("keeps the most attempts of each kind: 5 for an e-mail, 8 for a webhook", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ids = yield* queuedAlert("attempts.example.com");
      yield* claimBoth(ids);
      yield* TestClock.adjust(20 * MINUTE);
      const withAttempts = (attempts: number) =>
        Effect.andThen(sql`UPDATE monitoring_deliveries SET attempts = ${attempts}`, swept);
      expect(yield* withAttempts(4)).toEqual(sorted([ids.email, ids.webhook]));
      expect(yield* withAttempts(5)).toEqual([ids.webhook]);
      expect(yield* withAttempts(7)).toEqual([ids.webhook]);
      expect(yield* withAttempts(8)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("stops 23 hours after the alert, while the mail provider still knows the key", () =>
    Effect.gen(function* () {
      const ids = yield* queuedAlert("window.example.com");
      yield* claimBoth(ids);
      yield* TestClock.adjust(23 * HOUR - 1);
      expect(yield* swept).toEqual(sorted([ids.email, ids.webhook]));
      yield* TestClock.adjust(1);
      expect(yield* swept).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("A delivery whose next attempt was lost", () => {
  it.effect("goes out through the sweep after the longest planned wait", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const ids = yield* queuedAlert("lost-retry.example.com");
      yield* Ref.set(harness.mailFailures, 1);
      yield* Ref.set(
        harness.replies,
        new Map([[HOOK, [{ status: 503, headers: { "retry-after": "3600" } }]]]),
      );
      expect(yield* deliverEmail(ids.email)).toEqual({ kind: "retry", delaySeconds: 30 });
      expect(yield* deliverWebhook(ids.webhook)).toEqual({ kind: "retry", delaySeconds: 3600 });
      // The queue can still hold the message of the next attempt.
      yield* TestClock.adjust(70 * MINUTE - 1);
      expect(yield* swept).toEqual([]);
      yield* TestClock.adjust(1);
      expect(yield* swept).toEqual(sorted([ids.email, ids.webhook]));
    }).pipe(Effect.provide(flowLayer)),
  );
});

type Messages = Effect.Success<ReturnType<typeof unsentDeliveryMessages>>;

/** Sends the messages of one sweep to the functions of the consumer. */
const consume = ({ deliveries, mcpDeliveries }: Messages) =>
  Effect.gen(function* () {
    const statuses = [];
    for (const { id, kind, attempts } of deliveries) {
      const step =
        kind === "email" ? yield* deliverEmail(id, attempts) : yield* deliverWebhook(id, attempts);
      statuses.push(step.kind === "done" ? step.status : step.kind);
    }
    for (const { id, attempt, updatedAt } of mcpDeliveries) {
      const step = yield* deliverMcpEvent({ deliveryId: id, attempt, updatedAt });
      statuses.push(step.kind === "done" ? step.status : step.kind);
    }
    return statuses;
  });

/** Runs `effect` with workers that stop after the send: the end of each claim is lost. */
const stopped = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const events = yield* McpEvents;
    const finishDelivery = () => Effect.succeed(false);
    return yield* effect.pipe(
      Effect.provideService(Monitoring, { ...monitoring, finishDelivery }),
      Effect.provideService(McpEvents, { ...events, finishDelivery }),
    );
  });

const requestCount = Effect.flatMap(Harness, (harness) =>
  Effect.map(Ref.get(harness.requests), (requests) => requests.length),
);

const answerWith = (url: string, status: number) =>
  Effect.flatMap(Harness, (harness) => Ref.set(harness.replies, new Map([[url, [{ status }]]])));

describe("Messages of the sweep that come late or two times", () => {
  it.effect("do not send an e-mail again when the mail provider can have lost the key", () =>
    Effect.gen(function* () {
      const { email } = yield* queuedAlert("late-message.example.com");
      yield* stopped(deliverEmail(email));
      yield* TestClock.adjust(23 * HOUR - 5 * MINUTE);
      const messages = yield* unsentDeliveryMessages();
      expect(Arr.map(messages.deliveries, ({ id }) => id)).toContain(email);
      // The queue holds the message for 70 minutes.
      yield* TestClock.adjust(70 * MINUTE);
      yield* consume(messages);
      expect(yield* Ref.get((yield* Harness).mail)).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("take one attempt together, so the last attempt stays the last", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ids = yield* queuedAlert("two-sweeps.example.com");
      yield* claimBoth(ids);
      yield* sql`UPDATE monitoring_deliveries SET attempts = 4 WHERE id = ${ids.email}`;
      yield* sql`UPDATE monitoring_deliveries SET attempts = 7 WHERE id = ${ids.webhook}`;
      yield* answerWith(HOOK, 200);
      yield* TestClock.adjust(20 * MINUTE);
      const first = yield* unsentDeliveryMessages();
      yield* TestClock.adjust(5 * MINUTE);
      const second = yield* unsentDeliveryMessages();
      expect(second.deliveries).toEqual(first.deliveries);
      yield* stopped(consume(first));
      yield* TestClock.adjust(2 * MINUTE);
      expect(yield* consume(second)).toEqual(["final", "final"]);
      expect(yield* Ref.get((yield* Harness).mail)).toHaveLength(1);
      expect(yield* requestCount).toBe(1);
      const rows = yield* sql`SELECT attempts FROM monitoring_deliveries ORDER BY attempts`;
      expect(rows).toEqual([{ attempts: 5 }, { attempts: 8 }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("do not end the planned attempts of an MCP event", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-late-message.example.com");
      yield* answerWith(CALLBACK, 503);
      yield* TestClock.adjust(MINUTE);
      yield* stopped(deliverMcpEvent({ deliveryId: id, attempt: 1 }));
      yield* TestClock.adjust(20 * MINUTE);
      const messages = yield* unsentDeliveryMessages();
      expect(messages.mcpDeliveries).toHaveLength(1);
      // The queue delivers its own message first, and that attempt plans the next one.
      const step = yield* deliverMcpEvent({ deliveryId: id, attempt: 2 });
      expect(step).toEqual({ kind: "retry", delaySeconds: 60 });
      yield* TestClock.adjust(1000);
      expect(yield* consume(messages)).toEqual(["final"]);
      expect(yield* requestCount).toBe(2);
      yield* answerWith(CALLBACK, 200);
      expect(yield* deliverMcpEvent({ deliveryId: id, attempt: 3 })).toEqual({
        kind: "done",
        status: "delivered",
      });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("The retry of an attempt that the sweep gave", () => {
  it.effect("sends no e-mail when the mail provider can have lost the key", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { email } = yield* queuedAlert("late-retry.example.com");
      yield* stopped(deliverEmail(email));
      yield* TestClock.adjust(23 * HOUR - 5 * MINUTE);
      yield* Ref.set(harness.mailFailures, 1);
      expect(yield* deliverEmail(email, 1)).toEqual({ kind: "retry", delaySeconds: 60 });
      const next = nextSeenAttempts(1);
      expect(next).toBe(2);
      // The queue holds the message of the next attempt for 70 minutes.
      yield* TestClock.adjust(70 * MINUTE);
      expect(yield* deliverEmail(email, next)).toEqual({ kind: "done", status: "final" });
      expect(yield* Ref.get(harness.mail)).toHaveLength(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("goes out for an old delivery that had no attempt before the sweep", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const { email } = yield* queuedAlert("old-first.example.com");
      yield* TestClock.adjust(3 * DAY);
      yield* Ref.set(harness.mailFailures, 1);
      expect(yield* deliverEmail(email, 0)).toEqual({ kind: "retry", delaySeconds: 30 });
      const next = nextSeenAttempts(0);
      expect(next).toBeUndefined();
      expect(yield* deliverEmail(email, next)).toEqual({ kind: "done", status: "delivered" });
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("A second message of the sweep for a delivery without a claim", () => {
  it.effect("does nothing while the next attempt is planned", () =>
    Effect.gen(function* () {
      const harness = yield* Harness;
      const ids = yield* queuedAlert("first-sweep.example.com");
      const { deliveryId: id } = yield* queuedRegression("mcp-first-sweep.example.com");
      yield* Ref.set(harness.mailFailures, 1);
      yield* Ref.set(
        harness.replies,
        new Map([
          [HOOK, [{ status: 503 }]],
          [CALLBACK, [{ status: 503 }]],
        ]),
      );
      yield* TestClock.adjust(10 * MINUTE);
      const messages = yield* unsentDeliveryMessages();
      expect(yield* swept).toEqual(sorted([ids.email, ids.webhook, id]));
      expect(yield* consume(messages)).toEqual(["retry", "retry", "retry"]);
      yield* TestClock.adjust(1000);
      expect(yield* consume(messages)).toEqual(["final", "final", "final"]);
      expect(yield* requestCount).toBe(2);
      expect(yield* Ref.get(harness.mail)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );
});

describe("An MCP event that a worker claimed and nobody finished", () => {
  it.effect("goes out through the sweep with the last attempt", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-stopped.example.com");
      yield* TestClock.adjust(MINUTE);
      yield* (yield* McpEvents).claimDelivery(id);
      yield* TestClock.adjust(20 * MINUTE - 1);
      expect(yield* swept).toEqual([]);
      yield* TestClock.adjust(1);
      const messages = yield* unsentDeliveryMessages();
      expect(messages.mcpDeliveries).toMatchObject([{ id, attempt: 8 }]);
      yield* answerWith(CALLBACK, 200);
      expect(yield* consume(messages)).toEqual(["delivered"]);
      expect(yield* consume(messages)).toEqual(["final"]);
      expect(yield* requestCount).toBe(1);
      expect(yield* swept).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("is not skipped by a late message of the sweep while the ownership is renewed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { deliveryId: id, setup } = yield* queuedRegression("mcp-renewed.example.com");
      const expiresIn = (ms: number) =>
        Effect.flatMap(
          Clock.currentTimeMillis,
          (now) =>
            sql`UPDATE monitored_sites SET ownership_expires_at = ${now + ms} WHERE id = ${setup.site.id}`,
        );
      yield* answerWith(CALLBACK, 503);
      yield* TestClock.adjust(MINUTE);
      yield* stopped(deliverMcpEvent({ deliveryId: id, attempt: 1 }));
      yield* TestClock.adjust(20 * MINUTE);
      const messages = yield* unsentDeliveryMessages();
      yield* deliverMcpEvent({ deliveryId: id, attempt: 2 });
      yield* expiresIn(-1000);
      expect(yield* consume(messages)).toEqual(["final"]);
      yield* expiresIn(DAY);
      yield* answerWith(CALLBACK, 200);
      expect(yield* deliverMcpEvent({ deliveryId: id, attempt: 3 })).toEqual({
        kind: "done",
        status: "delivered",
      });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("starts at the first attempt when no worker claimed the event", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-new.example.com");
      yield* TestClock.adjust(3 * DAY);
      expect((yield* unsentDeliveryMessages()).mcpDeliveries).toMatchObject([{ id, attempt: 1 }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gets no request after a worker stopped in the last attempt", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-last.example.com");
      yield* answerWith(CALLBACK, 503);
      yield* stopped(deliverMcpEvent({ deliveryId: id, attempt: 8 }));
      const row = yield* (yield* McpEvents).getDelivery(id);
      expect(Option.getOrThrow(row).status).toBe("failed");
      yield* TestClock.adjust(2 * HOUR);
      expect(yield* swept).toEqual([]);
      const again = yield* deliverMcpEvent({ deliveryId: id, attempt: 8 });
      expect(again).toEqual({ kind: "done", status: "final" });
      expect(yield* requestCount).toBe(1);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("goes out 70 minutes after a failed attempt, also when the event is old", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-old.example.com");
      yield* answerWith(CALLBACK, 503);
      for (const wait of [0, 2 * MINUTE, 3 * DAY]) {
        yield* TestClock.adjust(wait);
        const step = yield* deliverMcpEvent({ deliveryId: id, attempt: 1 });
        expect(step).toEqual({ kind: "retry", delaySeconds: 30 });
        yield* TestClock.adjust(70 * MINUTE - 1);
        expect(yield* swept).toEqual([]);
        yield* TestClock.adjust(1);
        expect(yield* swept).toEqual([id]);
      }
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gets no message of the sweep while its next attempt is planned", () =>
    Effect.gen(function* () {
      const { deliveryId: id } = yield* queuedRegression("mcp-planned.example.com");
      yield* answerWith(CALLBACK, 503);
      const steps = [];
      // The queue sends each planned attempt. The sweep runs every 5 minutes between them.
      for (const attempt of Arr.range(1, 8)) {
        const step = yield* deliverMcpEvent({ deliveryId: id, attempt });
        steps.push(step.kind === "retry" ? step.delaySeconds : step.status);
        const wait = step.kind === "retry" ? step.delaySeconds * 1000 : 0;
        for (let waited = 0; waited < wait; waited += 5 * MINUTE) {
          expect([attempt, waited, yield* swept]).toEqual([attempt, waited, []]);
          yield* TestClock.adjust(Math.min(5 * MINUTE, wait - waited));
        }
      }
      expect(steps).toEqual([30, 60, 120, 240, 480, 960, 1920, "failed"]);
      expect(yield* requestCount).toBe(8);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("cannot be finished by a worker whose claim another worker took over", () =>
    Effect.gen(function* () {
      const events = yield* McpEvents;
      const { deliveryId: id } = yield* queuedRegression("mcp-lost-claim.example.com");
      yield* TestClock.adjust(MINUTE);
      const first = Option.getOrThrow(yield* events.claimDelivery(id));
      yield* TestClock.adjust(2 * MINUTE);
      const second = Option.getOrThrow(yield* events.claimDelivery(id));
      expect(yield* events.finishDelivery(second, "pending")).toBe(true);
      expect(yield* events.finishDelivery(first, "failed")).toBe(false);
      expect(Option.getOrThrow(yield* events.getDelivery(id)).status).toBe("pending");
    }).pipe(Effect.provide(flowLayer)),
  );
});
