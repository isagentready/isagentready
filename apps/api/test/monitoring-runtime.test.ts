/**
 * The monitoring queue consumer and the sweeps, on the domain harness of
 * `packages/monitoring` (a fresh SQLite database and fakes for each outside
 * effect). The ports of the Worker (queue, site alarm, scan start) are
 * recording fakes.
 */
import * as Hex from "effect/encoding/Hex";
import { sha256 } from "@isagentready/monitoring/Crypto";
import { describe, expect, it } from "@effect/vitest";
import { McpEvents } from "@isagentready/db/McpEvents";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringSecrets, testSecrets } from "@isagentready/monitoring/Secrets";
import { proofUrl } from "@isagentready/monitoring/Ownership";
import { RECHECK_INTERVAL_MS } from "@isagentready/monitoring/Schedule";
import { MonitoringConfig } from "@isagentready/monitoring/Services";
import { HttpClientError, TransportError } from "effect/http/HttpClientError";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import { resendMailerLayer } from "../src/monitoring/mailer.ts";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Ref from "effect/Ref";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { completedScan, DAY, verifiedSite } from "../../../packages/monitoring/test/fixtures.ts";
import { channels, runWithScan } from "../../../packages/monitoring/test/delivery-helpers.ts";
import { queuedRegression } from "../../../packages/monitoring/test/mcp-helpers.ts";
import { flowLayer, Harness } from "../../../packages/monitoring/test/support.ts";
import {
  CHANNEL_EMAIL_ATTEMPTS,
  consumeBatch,
  DeadLetters,
  handleBody,
  FIRST_EVALUATION_DELAY_SECONDS,
  fiveMinuteSweep,
  handleMessage,
  RuntimeSendFailed,
  ScanStarter,
  SiteClocks,
} from "../src/monitoringRuntime/consumer.ts";
import {
  JobSendFailed,
  MonitoringJobs,
  type MonitoringMessage,
  type Send,
} from "../src/monitoring/messages.ts";

interface Ports {
  readonly sent: Ref.Ref<ReadonlyArray<Send>>;
  readonly armed: Ref.Ref<ReadonlyArray<readonly [string, number | null]>>;
  readonly started: Ref.Ref<ReadonlyArray<string>>;
  /** The scan starts that fail before one succeeds. */
  readonly startFailures: Ref.Ref<number>;
}

const portsOf = Effect.gen(function* () {
  const ports: Ports = {
    sent: yield* Ref.make<ReadonlyArray<Send>>([]),
    armed: yield* Ref.make<ReadonlyArray<readonly [string, number | null]>>([]),
    started: yield* Ref.make<ReadonlyArray<string>>([]),
    startFailures: yield* Ref.make(0),
  };
  const layer = Layer.mergeAll(
    Layer.succeed(MonitoringJobs, {
      send: (sends) => Ref.update(ports.sent, (list) => [...list, ...sends]),
    }),
    Layer.succeed(SiteClocks, {
      arm: (siteId, at) => Ref.update(ports.armed, (list) => [...list, [siteId, at] as const]),
    }),
    Layer.succeed(ScanStarter, {
      start: (scanId) =>
        Effect.gen(function* () {
          const failures = yield* Ref.get(ports.startFailures);
          if (failures > 0) {
            yield* Ref.set(ports.startFailures, failures - 1);
            return yield* new RuntimeSendFailed({ target: "scan" });
          }
          yield* Ref.update(ports.started, (list) => [...list, scanId]);
        }),
    }),
  );
  return { ports, layer };
});

/** Runs a message with the recording ports. */
const run = (
  message: MonitoringMessage,
  layer: Layer.Layer<MonitoringJobs | SiteClocks | ScanStarter>,
) => handleMessage(message).pipe(Effect.provide(layer));

const tags = (sends: ReadonlyArray<Send>): ReadonlyArray<string> =>
  Arr.map(sends, (item) => item.message._tag);

/** One request of the recording mail provider. */
interface MailRequest {
  readonly key: string | undefined;
  readonly body: string;
}

/**
 * A Resend mailer whose provider records each request. The first request
 * fails after the provider got it: the confirmation response is lost.
 */
const recordingMailer = (requests: Array<MailRequest>) =>
  resendMailerLayer(Option.some(Redacted.make("test"))).pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) => {
          requests.push({
            key: request.headers["idempotency-key"],
            body:
              request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "",
          });
          return requests.length === 1
            ? Effect.fail(new HttpClientError({ reason: new TransportError({ request }) }))
            : Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ id: "email-1" })));
        }),
      ),
    ),
  );

/** The first recorded request, or an empty request when the provider got none. */
const firstRequest = (requests: ReadonlyArray<MailRequest>): MailRequest =>
  requests[0] ?? { key: undefined, body: "" };

/** The state of a confirmation that a scenario changes before the retry. */
interface Confirmation {
  readonly body: string;
  readonly outboxId: string | null;
  readonly siteId: string;
}

type Prepare = (
  confirmation: Confirmation,
) => Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient>;

const keepState: Prepare = () => Effect.void;

/** The previous template used a different subject. All other provider fields match. */
const usePreviousSubject: Prepare = ({ body, outboxId }) =>
  Effect.gen(function* () {
    const previousBody = Str.replace(
      /"subject":"[^"]*"/u,
      '"subject":"Confirm your channel"',
    )(body);
    expect(previousBody).not.toBe(body);
    const previousDigest = Hex.encode(yield* sha256(previousBody));
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE monitoring_outbox SET payload = json_set(payload,
      '$.confirmation.digest', ${previousDigest}) WHERE id = ${outboxId}`;
  });

const loseOwnership: Prepare = ({ siteId }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE monitored_sites SET status = 'ownership_lost' WHERE id = ${siteId}`;
  });

const nextLinkKey = { id: "next", secret: new Uint8Array(32).fill(17) };
const currentLinkKey = testSecrets.linkKeys.keys[0];

/**
 * The changes after a lost confirmation response: the time that passes, the
 * state before the retry, the link keys of the retry, and the number of
 * provider requests. Only `rotate` sends the same request again.
 */
const confirmationScenarios = {
  rotate: {
    advance: 11 * 60_000,
    prepare: keepState,
    keys: [nextLinkKey, currentLinkKey],
    requests: 2,
  },
  revoke: { advance: 11 * 60_000, prepare: keepState, keys: [nextLinkKey], requests: 1 },
  expire: { advance: DAY, prepare: keepState, keys: [nextLinkKey, currentLinkKey], requests: 1 },
  "different-body": {
    advance: 11 * 60_000,
    prepare: keepState,
    keys: [nextLinkKey, { ...currentLinkKey, secret: nextLinkKey.secret }],
    requests: 1,
  },
  "previous-subject": {
    advance: 11 * 60_000,
    prepare: usePreviousSubject,
    keys: [nextLinkKey, currentLinkKey],
    requests: 1,
  },
  "lost-ownership": {
    advance: 11 * 60_000,
    prepare: loseOwnership,
    keys: [nextLinkKey, currentLinkKey],
    requests: 1,
  },
} as const;

describe("the monitoring queue consumer", () => {
  it.effect("plans the next attempt of a stranded e-mail with the guard of the sweep", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const setup = yield* verifiedSite("stranded-mail.example.com");
      yield* channels(setup.site.id);
      const { id: runId } = yield* runWithScan(setup, 2 * DAY, [["1.1", "fail"]]);
      yield* run({ _tag: "Evaluate", siteId: setup.site.id, runId }, layer);
      const emails = Effect.map(Ref.get(ports.sent), (sent) =>
        Arr.filter(sent, (item) => item.message._tag === "EmailDelivery"),
      );
      const [first] = yield* emails;
      const deliveryId =
        first?.message._tag === "EmailDelivery" ? first.message.deliveryId : "missing";
      // A worker claims the e-mail and stops before the send.
      yield* (yield* Monitoring).claimDelivery(deliveryId, "email");
      yield* TestClock.adjust(20 * 60_000);
      yield* Ref.set(ports.sent, []);
      yield* fiveMinuteSweep.pipe(Effect.provide(layer));
      const [again] = yield* emails;
      expect(again?.message).toEqual({ _tag: "EmailDelivery", deliveryId, seenAttempts: 1 });
      yield* Ref.set(ports.sent, []);
      yield* Ref.set((yield* Harness).mailFailures, 1);
      if (again !== undefined) yield* run(again.message, layer);
      expect(yield* emails).toEqual([
        { message: { _tag: "EmailDelivery", deliveryId, seenAttempts: 2 }, delaySeconds: 60 },
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("runs a due alarm once: one run, one scan start, one evaluation, the next alarm", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const setup = yield* verifiedSite("alarm.example.com");
      yield* TestClock.setTime(2 * DAY + 1000);
      yield* run({ _tag: "SiteAlarm", siteId: setup.site.id }, layer);
      const sent = yield* Ref.get(ports.sent);
      expect(tags(sent)).toEqual(["Evaluate"]);
      expect(sent[0]?.delaySeconds).toBe(FIRST_EVALUATION_DELAY_SECONDS);
      expect(yield* Ref.get(ports.started)).toHaveLength(1);
      const armed = yield* Ref.get(ports.armed);
      expect(armed).toHaveLength(1);
      expect(armed[0]?.[1]).toBeGreaterThanOrEqual(3 * DAY);

      // A repeated alarm of the same slot changes nothing and starts nothing.
      yield* run({ _tag: "SiteAlarm", siteId: setup.site.id }, layer);
      expect(tags(yield* Ref.get(ports.sent))).toEqual(["Evaluate"]);
      expect(yield* Ref.get(ports.started)).toHaveLength(1);
      expect(yield* Ref.get(ports.armed)).toHaveLength(2);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("leaves a failed scan start to the outbox, and the sweep starts it exactly once", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const setup = yield* verifiedSite("outbox.example.com");
      yield* Ref.set(ports.startFailures, 1);
      yield* TestClock.setTime(2 * DAY + 1000);
      yield* run({ _tag: "SiteAlarm", siteId: setup.site.id }, layer);
      expect(yield* Ref.get(ports.started)).toEqual([]);

      // Ten minutes later the sweep gives the outbox row again.
      yield* TestClock.setTime(2 * DAY + 11 * 60_000);
      yield* fiveMinuteSweep.pipe(Effect.provide(layer));
      const starts = Arr.filter(
        yield* Ref.get(ports.sent),
        (item) => item.message._tag === "ScanStart",
      );
      expect(starts).toHaveLength(1);
      // Two consumers of the same message: one start.
      const [first] = starts;
      if (first !== undefined) {
        yield* Effect.all([run(first.message, layer), run(first.message, layer)], {
          concurrency: "unbounded",
        });
      }
      expect(yield* Ref.get(ports.started)).toHaveLength(1);
      yield* TestClock.setTime(2 * DAY + 30 * 60_000);
      yield* Ref.set(ports.sent, []);
      yield* fiveMinuteSweep.pipe(Effect.provide(layer));
      expect(tags(yield* Ref.get(ports.sent))).not.toContain("ScanStart");
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect(
    "logs every count of a sweep that sends work, and logs nothing for an empty sweep",
    () =>
      Effect.gen(function* () {
        const { ports, layer } = yield* portsOf;
        const setup = yield* verifiedSite("late.example.com");
        const lines: Array<string> = [];
        const capture = Logger.layer([
          Logger.make(({ message }) => {
            lines.push(globalThis.String(message));
          }),
        ]);
        const sweep = fiveMinuteSweep.pipe(Effect.provide(Layer.merge(layer, capture)));

        // Before the slot nothing is late: the sweep sends nothing and logs nothing.
        yield* TestClock.setTime(DAY);
        yield* sweep;
        expect(yield* Ref.get(ports.sent)).toEqual([]);
        expect(lines).toEqual([]);

        // No alarm ran for the slot. 20 minutes later the sweep sends `SiteAlarm`.
        // The counts are in the message: the Worker logger writes each annotation
        // as a separate console line.
        const late = 2 * DAY + 20 * 60_000;
        yield* TestClock.setTime(late);
        yield* sweep;
        expect(tags(yield* Ref.get(ports.sent))).toEqual(["SiteAlarm"]);
        expect(lines).toEqual([
          "Monitoring sweep sent work: outbox=0 deliveries=0 waiting=0 late=1",
        ]);

        // The alarm runs, but the scan start fails. 11 minutes later the sweep
        // resends the outbox row only, and logs it.
        yield* Ref.set(ports.startFailures, 1);
        yield* run({ _tag: "SiteAlarm", siteId: setup.site.id }, layer);
        yield* Ref.set(ports.sent, []);
        yield* TestClock.setTime(late + 11 * 60_000);
        yield* sweep;
        expect(tags(yield* Ref.get(ports.sent))).toEqual(["ScanStart"]);
        expect(lines[1]).toBe("Monitoring sweep sent work: outbox=1 deliveries=0 waiting=0 late=0");
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("waits for an active scan, then sends one message per delivery", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const setup = yield* verifiedSite("evaluate.example.com", {
        checkpoints: [
          ["1.1", "pass"],
          ["1.3", "pass"],
        ],
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${setup.site.id}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
          'owner@example.com', 'verified', 1, 0, 1, 1, 1),
          (${uuidV4Unsafe()}, ${setup.site.id}, ${uuidV4Unsafe()}, 'webhook', 'https://receiver.example/hook',
          'https://receiver.example/hook', 'verified', 1, 0, 1, 1, 1)`;
      const at = 2 * DAY;
      const scan = yield* completedScan(setup.website, {
        at,
        score: 40,
        checkpoints: [
          ["1.1", "fail"],
          ["1.3", "pass"],
        ],
      });
      const monitoring = yield* Monitoring;
      const site = Option.getOrThrow(yield* monitoring.getSite(setup.site.id));
      const { run: scheduled } = yield* monitoring.scheduleSite({
        site,
        methodologyVersion: "2026-10-30",
        nextRunAt: at + DAY,
        reuseScanId: scan.id,
      });
      yield* TestClock.setTime(at + 1000);
      const message = { _tag: "Evaluate", siteId: setup.site.id, runId: scheduled.id } as const;
      yield* run(message, layer);
      expect(Arr.sort(tags(yield* Ref.get(ports.sent)), Order.String)).toEqual([
        "EmailDelivery",
        "WebhookDelivery",
      ]);
      // A repeated message sends the deliveries that no worker claimed, and no new alert.
      yield* Ref.set(ports.sent, []);
      yield* run(message, layer);
      expect(Arr.sort(tags(yield* Ref.get(ports.sent)), Order.String)).toEqual([
        "EmailDelivery",
        "WebhookDelivery",
      ]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("retries a failed alert e-mail as a delayed message", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const harness = yield* Harness;
      const setup = yield* verifiedSite("retry.example.com");
      const sql = yield* SqlClient.SqlClient;
      const channelId = uuidV4Unsafe();
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${channelId}, ${setup.site.id}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
          'owner@example.com', 'verified', 1, 0, 1, 1, 1)`;
      const at = 2 * DAY;
      const scan = yield* completedScan(setup.website, {
        at,
        score: 40,
        checkpoints: [["1.1", "fail"]],
      });
      const monitoring = yield* Monitoring;
      const site = Option.getOrThrow(yield* monitoring.getSite(setup.site.id));
      const { run: scheduled } = yield* monitoring.scheduleSite({
        site,
        methodologyVersion: "2026-10-30",
        nextRunAt: at + DAY,
        reuseScanId: scan.id,
      });
      yield* TestClock.setTime(at + 1000);
      yield* run({ _tag: "Evaluate", siteId: setup.site.id, runId: scheduled.id }, layer);
      const [delivery] = yield* Ref.get(ports.sent);
      yield* Ref.set(ports.sent, []);
      yield* TestClock.setTime(Date.UTC(1970, 11, 31, 23, 59, 59));
      yield* Ref.set(harness.mailFailures, 1);
      if (delivery !== undefined) {
        yield* run(delivery.message, layer);
      }
      const [retry] = yield* Ref.get(ports.sent);
      expect(retry?.message).toEqual(delivery?.message);
      expect(retry?.delaySeconds).toBeGreaterThan(0);
      if (retry !== undefined) {
        yield* TestClock.adjust(retry.delaySeconds * 1000);
        yield* Ref.set(ports.sent, []);
        yield* run(retry.message, layer);
      }
      expect(yield* Ref.get(ports.sent)).toEqual([]);
      expect(yield* Ref.get(harness.mail)).toHaveLength(1);
      const [email] = yield* Ref.get(harness.mail);
      expect(email?.html).toContain("&copy; 1970");
      expect(delivery?.message._tag).toBe("EmailDelivery");
      expect(email?.idempotencyKey).toBe(
        delivery?.message._tag === "EmailDelivery" ? delivery.message.deliveryId : "",
      );
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("retires an attempted confirmation from before the request snapshot", () =>
    Effect.gen(function* () {
      const { layer } = yield* portsOf;
      const { site } = yield* verifiedSite("old-confirmation.example.com");
      const monitoring = yield* Monitoring;
      const channel = yield* monitoring.createChannel({
        siteId: site.id,
        requestId: uuidV4Unsafe(),
        kind: "email",
        target: "notify@example.com",
        accessManaged: false,
        event: null,
      });
      const id = channel.outboxId ?? "";
      // The claim of an older version: it counts the attempt and nothing more.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitoring_outbox SET attempts = attempts + 1 WHERE id = ${id}`;
      yield* run(
        {
          _tag: "ChannelEmail",
          purpose: "verification",
          siteId: site.id,
          channelId: channel.id,
          channelUpdatedAt: channel.updated_at,
          ownershipTokenVersion: site.ownership_token_version,
          outboxId: id,
          attempt: 2,
        },
        layer,
      );
      expect(yield* Ref.get((yield* Harness).mail)).toEqual([]);
      expect(Option.isNone(yield* monitoring.claimOutbox(id))).toBe(true);
    }).pipe(Effect.provide(flowLayer)),
  );

  for (const [name, scenario] of Rec.toEntries(confirmationScenarios)) {
    it.effect(
      `handles a lost confirmation response when the signing keys or link change: ${name}`,
      () =>
        Effect.gen(function* () {
          const { ports, layer } = yield* portsOf;
          const { site } = yield* verifiedSite("confirmation.example.com");
          const channel = yield* (yield* Monitoring).createChannel({
            siteId: site.id,
            requestId: uuidV4Unsafe(),
            kind: "email",
            target: "notify@example.com",
            accessManaged: false,
            event: null,
          });
          const message = {
            _tag: "ChannelEmail",
            purpose: "verification",
            siteId: site.id,
            channelId: channel.id,
            channelUpdatedAt: channel.updated_at,
            ownershipTokenVersion: site.ownership_token_version,
            outboxId: channel.outboxId,
            attempt: 1,
          } as const;
          const requests: Array<MailRequest> = [];
          const mailer = recordingMailer(requests);
          const send = (job: MonitoringMessage) => run(job, layer).pipe(Effect.provide(mailer));
          yield* send(message);
          const retries = (yield* Ref.get(ports.sent)).slice(0, 1);
          expect(tags(retries)).toEqual(["ChannelEmail"]);
          const first = firstRequest(requests);
          expect(first.key).toBe(channel.outboxId);
          expect(first.body).toContain("/monitoring/email/verify?token=v1.");
          const sql = yield* SqlClient.SqlClient;
          const [snapshot] = yield* sql<{ digest: string; payload: string }>`SELECT
            json_extract(payload, '$.confirmation.digest') AS digest, payload FROM monitoring_outbox
            WHERE id = ${channel.outboxId}`;
          expect(snapshot).toEqual({
            digest: Hex.encode(yield* sha256(first.body)),
            payload: expect.stringMatching(/^(?:(?!\?token=)[\s\S])*$/u),
          });
          yield* TestClock.adjust(scenario.advance);
          yield* scenario.prepare({
            body: first.body,
            outboxId: channel.outboxId,
            siteId: site.id,
          });
          yield* Effect.forEach(retries, (retry) =>
            send(retry.message).pipe(
              Effect.provideService(MonitoringSecrets, {
                ...testSecrets,
                linkKeys: { keys: scenario.keys },
              }),
              Effect.provideService(MonitoringConfig, {
                baseUrl: "https://new.example.com",
                allowHttpWebhooks: false,
              }),
            ),
          );
          const expected = Arr.makeBy(scenario.requests, () => first);
          expect(requests).toEqual(expected);
          const [settled] = yield* sql<{ closed: number; claimed_at: number | null }>`SELECT
            sent_at IS NOT NULL AS closed, claimed_at FROM monitoring_outbox WHERE id = ${channel.outboxId}`;
          expect(settled).toEqual({ closed: 1, claimed_at: null });
          yield* Ref.set(ports.sent, []);
          yield* fiveMinuteSweep.pipe(Effect.provide(layer));
          expect(tags(yield* Ref.get(ports.sent))).not.toContain("ChannelEmail");
          yield* send(message);
          expect(requests).toEqual(expected);
        }).pipe(Effect.provide(flowLayer)),
    );
  }

  it.effect(
    "resends a failed channel confirmation exactly once through the five-minute sweep",
    () =>
      Effect.gen(function* () {
        const { ports, layer } = yield* portsOf;
        const { site } = yield* verifiedSite("sweep-confirm.example.com");
        const channel = yield* (yield* Monitoring).createChannel({
          siteId: site.id,
          requestId: uuidV4Unsafe(),
          kind: "email",
          target: "notify@example.com",
          accessManaged: false,
          event: null,
        });
        const initial: MonitoringMessage = {
          _tag: "ChannelEmail",
          purpose: "verification",
          siteId: site.id,
          channelId: channel.id,
          channelUpdatedAt: channel.updated_at,
          ownershipTokenVersion: site.ownership_token_version,
          outboxId: channel.outboxId,
          attempt: 1,
        };
        const requests: Array<{ readonly key: string | undefined; readonly body: string }> = [];
        const mailer = resendMailerLayer(Option.some(Redacted.make("test"))).pipe(
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) => {
                requests.push({
                  key: request.headers["idempotency-key"],
                  body:
                    request.body._tag === "Uint8Array"
                      ? new TextDecoder().decode(request.body.body)
                      : "",
                });
                return requests.length === 1
                  ? Effect.fail(new HttpClientError({ reason: new TransportError({ request }) }))
                  : Effect.succeed(
                      HttpClientResponse.fromWeb(request, Response.json({ id: "email-2" })),
                    );
              }),
            ),
          ),
        );
        const send = (job: MonitoringMessage) => run(job, layer).pipe(Effect.provide(mailer));
        // First attempt fails; drop its queued retry so the outbox sweep must recover it.
        yield* send(initial);
        expect(requests).toHaveLength(1);
        yield* Ref.set(ports.sent, []);
        yield* TestClock.adjust(11 * 60_000);
        yield* fiveMinuteSweep.pipe(Effect.provide(layer));
        const swept = Arr.filter(
          yield* Ref.get(ports.sent),
          (item) => item.message._tag === "ChannelEmail",
        );
        expect(swept).toHaveLength(1);
        const [recovered] = swept;
        if (recovered !== undefined) {
          yield* Effect.all([send(recovered.message), send(recovered.message)], {
            concurrency: "unbounded",
          });
        }
        expect(requests).toHaveLength(2);
        expect(requests[1]).toEqual(requests[0]);
        yield* TestClock.adjust(20 * 60_000);
        yield* Ref.set(ports.sent, []);
        yield* fiveMinuteSweep.pipe(Effect.provide(layer));
        expect(tags(yield* Ref.get(ports.sent))).not.toContain("ChannelEmail");
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("bounds the attempts of a channel e-mail", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const harness = yield* Harness;
      yield* Ref.set(harness.mailFailures, 10);
      const message: MonitoringMessage = {
        _tag: "ChannelEmail",
        purpose: "verification",
        siteId: uuidV4Unsafe(),
        channelId: uuidV4Unsafe(),
        channelUpdatedAt: 1,
        ownershipTokenVersion: 1,
        outboxId: null,
        attempt: CHANNEL_EMAIL_ATTEMPTS,
      };
      yield* run(message, layer);
      expect(yield* Ref.get(ports.sent)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends a body that does not decode to the dead-letter queue and runs nothing", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const dead = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const deadLayer = Layer.succeed(DeadLetters, {
        send: (body) => Ref.update(dead, (list) => [...list, body]),
      });
      const body = { _tag: "SiteAlarm", siteId: "owner@example.com", extra: Str.repeat(70)("x") };
      yield* handleBody({ _tag: "SiteAlarm" }).pipe(Effect.provide(Layer.merge(layer, deadLayer)));
      yield* handleBody({ ...body, siteId: Str.repeat(65)("x") }).pipe(
        Effect.provide(Layer.merge(layer, deadLayer)),
      );
      expect(yield* Ref.get(dead)).toHaveLength(2);
      expect(yield* Ref.get(ports.sent)).toEqual([]);
      expect(yield* Ref.get(ports.armed)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("counts one failed recheck in each pause, for alarms and for the owner", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const harness = yield* Harness;
      const setup = yield* verifiedSite("repeated.example.com");
      const monitoring = yield* Monitoring;
      const siteNow = Effect.map(monitoring.getSite(setup.site.id), Option.getOrThrow);
      const expiry = (yield* siteNow).ownership_expires_at ?? 0;
      yield* TestClock.setTime(expiry - 6 * DAY);
      yield* Ref.set(harness.dns, new Map());
      const alarm: MonitoringMessage = { _tag: "SiteAlarm", siteId: setup.site.id };
      yield* Effect.forEach([alarm, alarm, alarm], (message) => run(message, layer));
      const queued = Arr.filter(
        Arr.map(yield* Ref.get(ports.sent), (send) => send.message),
        (message) => message._tag === "Recheck",
      );
      expect(queued).toHaveLength(3);
      yield* Effect.forEach(queued, (message) => run(message, layer));
      expect(yield* siteNow).toMatchObject({ status: "verified", ownership_failure_count: 1 });
      // The next recheck of the alarm is due after the pause.
      yield* TestClock.adjust(RECHECK_INTERVAL_MS);
      yield* Effect.forEach(queued, (message) => run(message, layer));
      expect(yield* siteNow).toMatchObject({ status: "verified", ownership_failure_count: 2 });
      // The owner asks for a check three times. The checks run, but the failure counts after the pause.
      const asked: MonitoringMessage = { _tag: "Recheck", siteId: setup.site.id, attempt: 1 };
      const before = Arr.length(yield* Ref.get(harness.requests));
      yield* Effect.forEach([asked, asked, asked], (message) => run(message, layer));
      expect(Arr.length(yield* Ref.get(harness.requests))).toBe(before + 3);
      expect(yield* siteNow).toMatchObject({ status: "verified", ownership_failure_count: 2 });
      yield* TestClock.adjust(RECHECK_INTERVAL_MS);
      yield* run(asked, layer);
      expect(yield* siteNow).toMatchObject({ status: "ownership_lost" });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect(
    "measures the pause from the counted failure, not from a check without a decision",
    () =>
      Effect.gen(function* () {
        const { ports, layer } = yield* portsOf;
        const harness = yield* Harness;
        const setup = yield* verifiedSite("alternating.example.com");
        const monitoring = yield* Monitoring;
        const siteNow = Effect.map(monitoring.getSite(setup.site.id), Option.getOrThrow);
        const start = ((yield* siteNow).ownership_expires_at ?? 0) - 6 * DAY;
        yield* TestClock.setTime(start);
        const asked: MonitoringMessage = { _tag: "Recheck", siteId: setup.site.id, attempt: 1 };
        yield* run(asked, layer);
        expect(yield* siteNow).toMatchObject({ ownership_failure_count: 1 });
        // After the pause, a temporary fault moves only the check time. Its retry finds no proof.
        yield* TestClock.adjust(RECHECK_INTERVAL_MS);
        const fault = { status: 503, body: "" };
        yield* Ref.set(harness.replies, new Map([[proofUrl("alternating.example.com"), [fault]]]));
        yield* run(asked, layer);
        expect(yield* siteNow).toMatchObject({
          ownership_checked_at: start + RECHECK_INTERVAL_MS,
          ownership_failure_count: 1,
        });
        yield* Ref.set(harness.replies, new Map());
        yield* TestClock.adjust(60_000);
        const retries = yield* Ref.get(ports.sent);
        expect(tags(retries)).toEqual(["Recheck"]);
        yield* Effect.forEach(retries, (retry) => run(retry.message, layer));
        expect(yield* siteNow).toMatchObject({ status: "verified", ownership_failure_count: 2 });
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("skips short burst retries for scheduled ifDue operational rechecks", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const harness = yield* Harness;
      const setup = yield* verifiedSite("scheduled-fault.example.com");
      const monitoring = yield* Monitoring;
      const siteNow = Effect.map(monitoring.getSite(setup.site.id), Option.getOrThrow);
      const start = ((yield* siteNow).ownership_expires_at ?? 0) - 6 * DAY;
      yield* TestClock.setTime(start);
      yield* Ref.set(
        harness.replies,
        new Map([[proofUrl("scheduled-fault.example.com"), [{ status: 503, body: "" }]]]),
      );
      yield* run({ _tag: "Recheck", siteId: setup.site.id, attempt: 1, ifDue: true }, layer);
      expect(tags(yield* Ref.get(ports.sent))).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("writes nothing for a failure in the pause, so a proof in progress still counts", () =>
    Effect.gen(function* () {
      const { layer } = yield* portsOf;
      const setup = yield* verifiedSite("in-progress.example.com");
      const monitoring = yield* Monitoring;
      const siteNow = Effect.map(monitoring.getSite(setup.site.id), Option.getOrThrow);
      yield* TestClock.setTime(((yield* siteNow).ownership_expires_at ?? 0) - 6 * DAY);
      const asked: MonitoringMessage = { _tag: "Recheck", siteId: setup.site.id, attempt: 1 };
      yield* run(asked, layer);
      const counted = yield* siteNow;
      expect(counted).toMatchObject({ ownership_failure_count: 1 });
      yield* TestClock.adjust(1000);
      yield* run(asked, layer);
      // The compare-and-set of a check that read the row before still matches.
      expect(yield* siteNow).toEqual(counted);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("counts one failure when the site pauses before its queued rechecks run", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const harness = yield* Harness;
      const setup = yield* verifiedSite("paused.example.com");
      const monitoring = yield* Monitoring;
      const siteNow = Effect.map(monitoring.getSite(setup.site.id), Option.getOrThrow);
      const before = yield* siteNow;
      yield* TestClock.setTime((before.ownership_expires_at ?? 0) - 6 * DAY);
      yield* Ref.set(harness.dns, new Map());
      const alarm: MonitoringMessage = { _tag: "SiteAlarm", siteId: setup.site.id };
      yield* Effect.forEach([alarm, alarm, alarm], (message) => run(message, layer));
      const queued = Arr.map(yield* Ref.get(ports.sent), (send) => send.message);
      yield* monitoring.changeSite(yield* siteNow, { status: "paused" }, []);
      yield* Effect.forEach(queued, (message) => run(message, layer));
      expect(yield* siteNow).toMatchObject({ status: "paused", ownership_failure_count: 1 });
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("runs a recheck again that the queue delivers again", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const harness = yield* Harness;
      const dead = Layer.succeed(DeadLetters, { send: () => Effect.void });
      const setup = yield* verifiedSite("redelivered.example.com");
      const monitoring = yield* Monitoring;
      const siteNow = Effect.map(monitoring.getSite(setup.site.id), Option.getOrThrow);
      yield* TestClock.setTime(((yield* siteNow).ownership_expires_at ?? 0) - 6 * DAY);
      const body = { _tag: "Recheck", siteId: setup.site.id, attempt: 1, ifDue: true };
      const deliver = (attempts: number) => {
        const stream = Stream.make({ body, attempts, ack: () => {}, retry: () => {} });
        return consumeBatch(stream, handleBody).pipe(Effect.provide(Layer.merge(layer, dead)));
      };
      yield* deliver(1);
      expect(yield* siteNow).toMatchObject({ ownership_failure_count: 1 });
      // Another message of the same pause does nothing. A redelivery follows a failure, so it runs.
      const proof = { status: 200, body: "isagentready-domain-verification=fixed" };
      yield* Ref.set(harness.replies, new Map([[proofUrl("redelivered.example.com"), [proof]]]));
      yield* deliver(1);
      expect(yield* siteNow).toMatchObject({ ownership_failure_count: 1 });
      yield* deliver(2);
      expect(yield* siteNow).toMatchObject({ status: "verified", ownership_failure_count: 0 });
      expect(yield* Ref.get(ports.sent)).toEqual([]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect(
    "re-enqueues stranded ownership_lost deliveries on Recheck retry and fiveMinuteSweep",
    () =>
      Effect.gen(function* () {
        const { ports, layer } = yield* portsOf;
        const harness = yield* Harness;
        const setup = yield* verifiedSite("stranded.example.com");
        const sql = yield* SqlClient.SqlClient;
        const channelId = uuidV4Unsafe();
        yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
            status, secret_version, access_managed, verified_at, inserted_at, updated_at)
          VALUES (${channelId}, ${setup.site.id}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
            'owner@example.com', 'verified', 1, 0, 1, 1, 1)`;
        const at = 2 * DAY;
        const scan = yield* completedScan(setup.website, {
          at,
          score: 80,
          checkpoints: [["1.1", "pass"]],
        });
        const monitoring = yield* Monitoring;
        const site = Option.getOrThrow(yield* monitoring.getSite(setup.site.id));
        const { run: scheduled } = yield* monitoring.scheduleSite({
          site,
          methodologyVersion: "2026-10-30",
          nextRunAt: at + DAY,
          reuseScanId: scan.id,
        });
        yield* TestClock.setTime(at + 1000);
        yield* run({ _tag: "Evaluate", siteId: setup.site.id, runId: scheduled.id }, layer);
        yield* Ref.set(ports.sent, []);
        yield* Ref.set(harness.dns, new Map());
        // Fail proof twice so the 3rd Recheck transitions the site to ownership_lost.
        yield* run({ _tag: "Recheck", siteId: setup.site.id, attempt: 1 }, layer);
        yield* TestClock.adjust(RECHECK_INTERVAL_MS);
        yield* run({ _tag: "Recheck", siteId: setup.site.id, attempt: 1 }, layer);
        yield* TestClock.adjust(RECHECK_INTERVAL_MS);
        yield* Ref.set(ports.sent, []);
        // Simulate queue failure right after markOwnershipLost commits.
        const failingQueue = Layer.succeed(MonitoringJobs, {
          send: () => Effect.fail(new JobSendFailed()),
        });
        const failed = yield* Effect.result(
          handleMessage({ _tag: "Recheck", siteId: setup.site.id, attempt: 1 }).pipe(
            Effect.provide(Layer.merge(layer, failingQueue)),
          ),
        );
        expect(failed._tag).toBe("Failure");
        // Retrying Recheck after ownership_lost must still emit the unsent delivery.
        yield* run({ _tag: "Recheck", siteId: setup.site.id, attempt: 1 }, layer);
        expect(tags(yield* Ref.get(ports.sent))).toContain("EmailDelivery");
        // The repeated message of an alarm does the same.
        yield* Ref.set(ports.sent, []);
        const repeated = {
          _tag: "Recheck",
          siteId: setup.site.id,
          attempt: 2,
          ifDue: true,
        } as const;
        yield* run(repeated, layer);
        expect(tags(yield* Ref.get(ports.sent))).toContain("EmailDelivery");
        // If that message were also lost, fiveMinuteSweep picks up unsent pending deliveries.
        yield* Ref.set(ports.sent, []);
        yield* TestClock.adjust(11 * 60_000);
        yield* fiveMinuteSweep.pipe(Effect.provide(layer));
        expect(tags(yield* Ref.get(ports.sent))).toContain("EmailDelivery");
      }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("sends the alert of an expired ownership, also after a lost queue message", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const setup = yield* verifiedSite("expired-alert.example.com");
      const siteId = setup.site.id;
      const sql = yield* SqlClient.SqlClient;
      const monitoring = yield* Monitoring;
      yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key,
          status, secret_version, access_managed, verified_at, inserted_at, updated_at)
        VALUES (${uuidV4Unsafe()}, ${siteId}, ${uuidV4Unsafe()}, 'email', 'owner@example.com',
          'owner@example.com', 'verified', 1, 0, 1, 1, 1)`;
      const at = 2 * DAY;
      const scan = yield* completedScan(setup.website, {
        at,
        score: 80,
        checkpoints: [["1.1", "pass"]],
      });
      yield* monitoring.scheduleSite({
        site: Option.getOrThrow(yield* monitoring.getSite(siteId)),
        methodologyVersion: "2026-10-30",
        nextRunAt: at + DAY,
        reuseScanId: scan.id,
      });
      // The late alarm job finds the site, because no alarm was set.
      yield* TestClock.setTime(200 * DAY);
      yield* fiveMinuteSweep.pipe(Effect.provide(layer));
      const alarm = { _tag: "SiteAlarm", siteId } as const;
      expect(Arr.map(yield* Ref.get(ports.sent), (item) => item.message)).toContainEqual(alarm);

      const failingQueue = Layer.succeed(MonitoringJobs, {
        send: () => Effect.fail(new JobSendFailed()),
      });
      const failed = yield* Effect.result(
        handleMessage(alarm).pipe(Effect.provide(Layer.merge(layer, failingQueue))),
      );
      expect(failed._tag).toBe("Failure");
      yield* Ref.set(ports.sent, []);
      yield* run(alarm, layer);
      const [delivery] = yield* sql`SELECT id FROM monitoring_deliveries`;
      expect(Arr.map(yield* Ref.get(ports.sent), (item) => item.message)).toEqual([
        { _tag: "EmailDelivery", deliveryId: delivery?.["id"] },
      ]);
      expect((yield* Ref.get(ports.armed)).at(-1)).toEqual([siteId, null]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("gives a stranded MCP event only the last attempt", () =>
    Effect.gen(function* () {
      const { ports, layer } = yield* portsOf;
      const { deliveryId } = yield* queuedRegression("mcp-sweep.example.com");
      const sweptMcp = Effect.gen(function* () {
        yield* Ref.set(ports.sent, []);
        yield* fiveMinuteSweep.pipe(Effect.provide(layer));
        const messages = Arr.map(yield* Ref.get(ports.sent), (item) => item.message);
        return Arr.filter(messages, (message) => message._tag === "McpDelivery");
      });
      yield* TestClock.adjust(11 * 60_000);
      expect(yield* sweptMcp).toMatchObject([{ _tag: "McpDelivery", deliveryId, attempt: 1 }]);
      // A worker claims the event and stops before the send.
      const claim = yield* (yield* McpEvents).claimDelivery(deliveryId);
      const updatedAt = Option.getOrThrow(claim).delivery.updated_at;
      yield* TestClock.adjust(20 * 60_000);
      const messages = yield* sweptMcp;
      expect(messages).toEqual([{ _tag: "McpDelivery", deliveryId, attempt: 8, updatedAt }]);
    }).pipe(Effect.provide(flowLayer)),
  );

  it.effect("acks successful siblings and retries only the failing message in a queue batch", () =>
    Effect.gen(function* () {
      const outcomes: Array<string> = [];
      const seen: Array<string> = [];
      const makeItem = (id: string) => ({
        body: { _tag: id },
        attempts: 1,
        ack: () => outcomes.push(`ack:${id}`),
        retry: () => outcomes.push(`retry:${id}`),
      });
      const stream = Stream.fromIterable([
        makeItem("first"),
        makeItem("broken"),
        makeItem("third"),
      ]);
      yield* consumeBatch(stream, (body) =>
        Effect.gen(function* () {
          const tag =
            typeof body === "object" && body !== null ? String(Reflect.get(body, "_tag")) : "";
          seen.push(tag);
          if (tag === "broken") {
            return yield* new JobSendFailed();
          }
        }),
      );
      expect(seen).toEqual(["first", "broken", "third"]);
      expect(outcomes).toEqual(["ack:first", "retry:broken", "ack:third"]);
    }),
  );
});
