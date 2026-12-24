/**
 * The monitoring endpoints through the frame and the API in memory. The
 * expected answers are those of the Phoenix controllers.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import {
  completedScan,
  DAY,
  type VerifiedSite,
  verifiedSite,
} from "../../../packages/monitoring/test/fixtures.ts";
import { Monitoring } from "@isagentready/db/Monitoring";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./support/app.ts";
import { makeRecorder, testServices } from "./support/harness.ts";
import {
  makeMonitoringRecorder,
  type MonitoringRecorder,
  monitoringOutbound,
  monitoringRuntime,
} from "./support/monitoring.ts";

const BASE = "https://api.example";

const encodeJson = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const NOW = 50 * DAY;

type Options = {
  readonly runtime?: "valid" | "missing-secrets" | "none";
  readonly outbound?: boolean;
};

const run = <A, E>(
  body: (
    recorder: MonitoringRecorder,
  ) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof services>>>,
  options: Options = {},
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(NOW);
    const recorder = yield* makeRecorder;
    const monitoring = yield* makeMonitoringRecorder;
    const open = yield* Ref.make(true);
    return yield* body(monitoring).pipe(
      Effect.provide(services(recorder, open, monitoring, options)),
    );
  });

const services = (
  recorder: Parameters<typeof testServices>[0],
  open: Ref.Ref<boolean>,
  monitoring: MonitoringRecorder,
  options: Options,
) => {
  const base = Layer.mergeAll(
    testServices(recorder),
    memoryRequestQuota(new Map()),
    burstLimit(open),
    faviconDoubles(),
  );
  const runtime =
    options.runtime === "none"
      ? Layer.empty
      : monitoringRuntime(monitoring, {
          secrets: options.runtime === "missing-secrets" ? "missing" : "valid",
        });
  const outbound = options.outbound === false ? Layer.empty : monitoringOutbound(monitoring);
  return Layer.mergeAll(runtime, outbound).pipe(Layer.provideMerge(base));
};

const call = (
  method: string,
  path: string,
  options: {
    readonly token?: string;
    readonly body?: unknown;
    readonly ip?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${BASE}${path}`, {
        method,
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "cf-connecting-ip": options.ip ?? "198.51.100.9",
          ...(options.token === undefined ? {} : { authorization: `Bearer ${options.token}` }),
          ...options.headers,
        },
        ...(options.body === undefined
          ? {}
          : { body: Option.getOrElse(encodeJson(options.body), () => "") }),
      }),
    );
    const raw = yield* Effect.promise(() => response.text());
    return {
      status: response.status,
      headers: response.headers,
      body: raw === "" ? null : Option.getOrNull(decodeJson(raw)),
    };
  });

const sites = "/api/v1/monitoring/sites";

/** The value at a path of a JSON body. */
const at = (value: unknown, ...path: ReadonlyArray<string>): unknown =>
  Arr.reduce(path, value, (acc, key) =>
    typeof acc === "object" && acc !== null ? Reflect.get(acc, key) : undefined,
  );

const text = (value: unknown): string => (typeof value === "string" ? value : "");

const problemOf = (path: string, status: number, code: string, title: string) => ({
  type: `https://isagentready.com/problems/${Str.replaceAll(code, "_", "-")}`,
  title,
  status,
  detail: "The request could not be completed",
  instance: path,
  error: code,
  message: "The request could not be completed",
});

/** Adds a run with a new completed scan to the site. */
const addRun = (
  setup: VerifiedSite,
  values: { readonly status: string; readonly conclusion: string | null; readonly at: number },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const siteId = setup.site.id;
    const scanId = (yield* completedScan(setup.website, {
      at: values.at,
      score: 80,
      checkpoints: [],
    })).id;
    const policy = yield* sql<{ readonly id: string }>`SELECT id FROM monitoring_policies
      WHERE monitored_site_id = ${siteId}`;
    const id = uuidV4Unsafe();
    yield* sql`INSERT INTO monitoring_runs (id, monitored_site_id, scan_id, policy_id, baseline_scan_id,
        scheduled_for, status, conclusion, severity, methodology_changed, result, evaluated_at,
        inserted_at, updated_at)
      VALUES (${id}, ${siteId}, ${scanId}, ${policy[0]?.id ?? ""}, ${setup.baseline.id}, ${values.at},
        ${values.status}, ${values.conclusion}, NULL, 0, ${'{"schema_version":"1","passed":true}'}, NULL,
        ${values.at}, ${values.at})`;
    return id;
  });

/** Adds a verified e-mail channel to the site. */
const addEmailChannel = (siteId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidV4Unsafe();
    yield* sql`INSERT INTO monitoring_channels (id, monitored_site_id, request_id, kind, target, target_key, status,
        secret_version, access_managed, verified_at, inserted_at, updated_at)
      VALUES (${id}, ${siteId}, ${uuidV4Unsafe()}, 'email', 'owner@example.com', 'owner@example.com',
        'verified', 1, 0, 1, 1, 1)`;
    return id;
  });

describe("POST /api/v1/monitoring/sites", () => {
  it.effect("creates a claim with its token, proof URL and challenge", () =>
    run(() =>
      Effect.gen(function* () {
        const created = yield* call("POST", sites, { body: { url: "https://claim.example.com" } });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
          site: { domain: "claim.example.com", status: "pending", locale: "en", channels: [] },
          proof_url: "https://claim.example.com/.well-known/isagentready-verification.txt",
        });
        expect(text(at(created.body, "management_token"))).toMatch(/^iar_mon_[\w-]{43}$/u);
        expect(text(at(created.body, "challenge"))).toMatch(/^isagentready-domain-verification=/u);
        const again = yield* call("POST", sites, { body: { url: "claim.example.com" } });
        expect(again).toMatchObject({ status: 409, body: { error: "claim_pending" } });
      }),
    ),
  );

  it.effect(
    "answers 400 without a url, 422 for a bad URL or locale, 409 for a monitored domain",
    () =>
      run(() =>
        Effect.gen(function* () {
          expect((yield* call("POST", sites, { body: { locale: "en" } })).body).toEqual(
            problemOf(sites, 400, "bad_request", "Bad request"),
          );
          expect((yield* call("POST", sites, { body: { url: "localhost" } })).body).toEqual(
            problemOf(sites, 422, "validation_error", "Validation error"),
          );
          expect(
            (yield* call("POST", sites, { body: { url: "x.example.com", locale: "de" } })).status,
          ).toBe(422);
          expect(
            (yield* call("POST", sites, { body: { url: "x.example.com", locale: null } })).status,
          ).toBe(422);
          yield* verifiedSite("taken.example.com");
          expect(
            (yield* call("POST", sites, { body: { url: "https://taken.example.com" } })).body,
          ).toEqual(problemOf(sites, 409, "domain_already_monitored", "Conflict"));
        }),
      ),
  );

  it.effect("answers 503 when the secrets are missing", () =>
    run(
      () =>
        Effect.gen(function* () {
          const created = yield* call("POST", sites, { body: { url: "https://a.example.com" } });
          expect(created).toMatchObject({ status: 503, body: { error: "monitoring_unavailable" } });
        }),
      { runtime: "missing-secrets" },
    ),
  );
});

describe("verify and recovery", () => {
  it.effect("queues one ownership check for the token alone", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const created = yield* call("POST", sites, { body: { url: "https://verify.example.com" } });
        const site = { id: text(at(created.body, "site", "id")) };
        const token = text(at(created.body, "management_token"));
        const verified = yield* call("POST", `${sites}/${Str.toUpperCase(site.id)}/verify`, {
          token,
        });
        expect(verified).toMatchObject({ status: 202, body: { status: "verification_queued" } });
        expect(yield* Ref.get(recorder.sent)).toEqual([
          { message: { _tag: "Recheck", siteId: site.id, attempt: 1 }, delaySeconds: 0 },
        ]);
        expect(
          (yield* call("POST", `${sites}/${site.id}/verify`, { token: `${token}x` })).status,
        ).toBe(404);
        yield* Ref.set(recorder.queueDown, true);
        expect((yield* call("POST", `${sites}/${site.id}/verify`, { token })).body).toEqual(
          problemOf(`${sites}/${site.id}/verify`, 503, "queue_unavailable", "Request failed"),
        );
      }),
    ),
  );

  it.effect("answers 202 for each site and sends one recovery e-mail to a verified site", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("recover.example.com");
        const channel = yield* addEmailChannel(setup.site.id);
        const unknown = yield* call("POST", `${sites}/${uuidV4Unsafe()}/recovery`);
        expect(unknown).toMatchObject({ status: 202, body: { status: "recovery_requested" } });
        expect(yield* Ref.get(recorder.sent)).toEqual([]);
        expect((yield* call("POST", `${sites}/${setup.site.id}/recovery`)).status).toBe(202);
        // A second request within five minutes sends nothing more.
        expect((yield* call("POST", `${sites}/${setup.site.id}/recovery`)).status).toBe(202);
        expect(yield* Ref.get(recorder.sent)).toEqual([
          {
            message: {
              _tag: "ChannelEmail",
              purpose: "recovery",
              siteId: setup.site.id,
              channelId: channel,
              channelUpdatedAt: 1,
              ownershipTokenVersion: 1,
              outboxId: null,
              attempt: 1,
            },
            delaySeconds: 0,
          },
        ]);
        expect((yield* call("POST", `${sites}/${setup.site.id}/recovery`)).status).toBe(202);
        const limited = yield* call("POST", `${sites}/${setup.site.id}/recovery`);
        expect(limited.status).toBe(429);
        expect(limited.body).toEqual(
          problemOf(`${sites}/${setup.site.id}/recovery`, 429, "rate_limited", "Too many requests"),
        );
        expect(limited.headers.get("retry-after")).toBe(limited.headers.get("ratelimit-reset"));
        expect(limited.headers.get("ratelimit-limit")).toBe("3");
        expect(limited.headers.get("ratelimit-remaining")).toBe("0");
        // Another spelling of the same id shares the bucket.
        const upper = yield* call("POST", `${sites}/${Str.toUpperCase(setup.site.id)}/recovery`);
        expect(upper.status).toBe(429);
      }),
    ),
  );
});

describe("the site of a token", () => {
  it.effect("reads, updates and deletes the site", () =>
    run(() =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("site.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}`;
        const shown = yield* call("GET", `${sites}/${Str.toUpperCase(setup.site.id)}`, { token });
        expect(shown).toMatchObject({
          status: 200,
          body: { id: setup.site.id, domain: "site.example.com", schedule: "daily", channels: [] },
        });
        const updated = yield* call("PATCH", path, { token, body: { schedule: "weekly" } });
        expect(updated).toMatchObject({ status: 200, body: { schedule: "weekly" } });
        expect((yield* call("PATCH", path, { token, body: { schedule: "hourly" } })).body).toEqual(
          problemOf(path, 422, "validation_error", "Validation error"),
        );
        expect((yield* call("DELETE", path, { token })).status).toBe(204);
        expect((yield* call("GET", path, { token })).status).toBe(404);
      }),
    ),
  );

  it.effect("runs the alarm of the site after a schedule change, and not after a refused one", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("alarm.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}`;
        const refused = yield* call("PATCH", path, { token, body: { schedule: "hourly" } });
        expect(refused.status).toBe(422);
        expect(yield* Ref.get(recorder.sent)).toEqual([]);
        const changed = yield* call("PATCH", path, { token, body: { schedule: "weekly" } });
        expect(changed.status).toBe(200);
        expect(yield* Ref.get(recorder.sent)).toEqual([
          { message: { _tag: "SiteAlarm", siteId: setup.site.id }, delaySeconds: 0 },
        ]);
        // The change is stored, so a lost message does not fail the request.
        yield* Ref.set(recorder.queueDown, true);
        const paused = yield* call("PATCH", path, { token, body: { status: "paused" } });
        expect(paused).toMatchObject({ status: 200, body: { status: "paused" } });
      }),
    ),
  );

  it.effect("answers the status of the latest run with the status code of Phoenix", () =>
    run(() =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("status.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}/status`;
        expect((yield* call("GET", path, { token })).body).toEqual(
          problemOf(path, 404, "not_found", "Not found"),
        );
        const codes = [];
        const cases = [
          ["awaiting_scan", null],
          ["evaluated", "success"],
          ["evaluated", "failure"],
          ["scan_failed", "error"],
        ] as const;
        for (const [index, [status, conclusion]] of cases.entries()) {
          yield* addRun(setup, { status, conclusion, at: 2_000 + index });
          const answer = yield* call("GET", path, { token });
          codes.push(answer.status);
          expect(answer.body).toMatchObject({
            schema_version: "1",
            passed: true,
            run_id: expect.any(String),
          });
        }
        expect(codes).toEqual([202, 200, 412, 503]);
      }),
    ),
  );
});

describe("policies and history", () => {
  it.effect("reads the policy, creates a version and replays a request id", () =>
    run(() =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("policy.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}/policies`;
        expect(yield* call("GET", `${sites}/${setup.site.id}/policy`, { token })).toMatchObject({
          status: 200,
          body: { version: 1, profile: "stable_core" },
        });
        const requestId = uuidV4Unsafe();
        const body = {
          request_id: Str.toUpperCase(requestId),
          schema_version: "1",
          profile: "stable_core",
          baseline_scan_id: setup.baseline.id,
          required_checks: [{ id: "1.1", minimum_status: "pass" }],
        };
        expect(yield* call("POST", path, { token, body })).toMatchObject({
          status: 201,
          body: { version: 2 },
        });
        expect(
          yield* call("POST", path, { token, body: { ...body, request_id: requestId } }),
        ).toMatchObject({
          status: 200,
          body: { version: 2 },
        });
      }),
    ),
  );

  it.effect("answers 422 with the details of Phoenix", () =>
    run(() =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("policy-errors.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}/policies`;
        expect((yield* call("POST", path, { token, body: { request_id: 5 } })).body).toEqual(
          problemOf(path, 422, "validation_error", "Validation error"),
        );
        const refused = yield* call("POST", path, {
          token,
          body: { request_id: uuidV4Unsafe(), baseline_scan_id: uuidV4Unsafe() },
        });
        expect(refused.body).toEqual({
          ...problemOf(path, 422, "validation_error", "Validation error"),
          details: {
            profile: ["can't be blank"],
            methodology_version: ["can't be blank"],
            baseline_scan_id: ["does not exist"],
            schema_version: ["can't be blank"],
          },
        });
      }),
    ),
  );

  it.effect(
    "lists the runs with the limit of Phoenix, refuses a foreign cursor, and gives a diff",
    () =>
      run(() =>
        Effect.gen(function* () {
          const setup = yield* verifiedSite("history.example.com");
          const token = setup.token;
          const path = `${sites}/${setup.site.id}/history`;
          const first = yield* addRun(setup, {
            status: "evaluated",
            conclusion: "success",
            at: 2_000,
          });
          yield* addRun(setup, {
            status: "evaluated",
            conclusion: "success",
            at: 3_000,
          });
          const listed = (query: string) =>
            Effect.map(call("GET", `${path}${query}`, { token }), (answer) => {
              const runs = at(answer.body, "runs");
              return Arr.isArray(runs) ? runs.length : -1;
            });
          expect(yield* listed("")).toBe(2);
          expect(yield* listed("?limit=1")).toBe(1);
          expect(yield* listed("?limit=0")).toBe(2);
          expect(yield* listed("?limit=1x")).toBe(2);
          expect(yield* listed(`?before=${Str.toUpperCase(first)}`)).toBe(0);
          const foreign = yield* call("GET", `${path}?before=${uuidV4Unsafe()}`, { token });
          expect(foreign.body).toEqual({
            ...problemOf(`${path}`, 400, "invalid_cursor", "Bad request"),
            detail: "The before cursor is not a monitoring run of this site",
            message: "The before cursor is not a monitoring run of this site",
          });
          const diff = yield* call("GET", `${sites}/${setup.site.id}/runs/${first}/diff`, {
            token,
          });
          expect(diff).toMatchObject({ status: 200, body: { schema_version: "1", passed: true } });
          expect(
            (yield* call("GET", `${sites}/${setup.site.id}/runs/nope/diff`, { token })).status,
          ).toBe(404);
        }),
      ),
  );
});

describe("channels", () => {
  it.effect("creates an e-mail channel and queues its confirmation e-mail", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("channels.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}/channels`;
        const requestId = uuidV4Unsafe();
        const created = yield* call("POST", path, {
          token,
          body: { request_id: requestId, kind: "email", target: "Owner@Example.com" },
        });
        expect(created).toMatchObject({
          status: 201,
          body: { channel: { kind: "email", status: "pending", target: "O***@Example.com" } },
        });
        const sent = yield* Ref.get(recorder.sent);
        expect(
          Arr.map(sent, (send) => [send.message._tag, Reflect.get(send.message, "attempt")]),
        ).toEqual([["ChannelEmail", 1]]);
        const replay = yield* call("POST", path, {
          token,
          body: { request_id: requestId, kind: "email", target: "other@example.com" },
        });
        expect(replay.status).toBe(201);
        expect(yield* Ref.get(recorder.sent)).toHaveLength(1);
      }),
    ),
  );

  it.effect("answers 429 above the confirmations of a mailbox and stores no channel", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("confirmations.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}/channels`;
        const create = (target: string) =>
          call("POST", path, {
            token,
            body: { request_id: uuidV4Unsafe(), kind: "email", target },
          });
        const channelCount = Effect.gen(function* () {
          return (yield* (yield* Monitoring).channels(setup.site.id)).length;
        });
        for (const _ of Arr.range(1, 5)) {
          const created = yield* create("alerts@example.com");
          expect(created.status).toBe(201);
          const id = at(created.body, "channel", "id");
          expect((yield* call("DELETE", `${path}/${String(id)}`, { token })).status).toBe(204);
        }
        const refused = yield* create("alerts+more@example.com");
        expect(refused).toMatchObject({ status: 429, body: { error: "rate_limited" } });
        expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
        expect(yield* channelCount).toBe(0);
        expect(yield* Ref.get(recorder.sent)).toHaveLength(5);
        expect((yield* create("other@example.com")).status).toBe(201);
      }),
    ),
  );

  it.effect("answers 503 and stores no channel when the confirmation limit fails", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const { site, token } = yield* verifiedSite("counters.example.com");
        const create = call("POST", `${sites}/${site.id}/channels`, {
          token,
          body: { request_id: uuidV4Unsafe(), kind: "email", target: "alerts@example.com" },
        });
        yield* Ref.set(recorder.countersDown, true);
        expect(yield* create).toMatchObject({ status: 503, body: { error: "unavailable" } });
        expect(yield* (yield* Monitoring).channels(site.id)).toEqual([]);
        expect(yield* Ref.get(recorder.sent)).toEqual([]);
        yield* Ref.set(recorder.countersDown, false);
        expect((yield* create).status).toBe(201);
      }),
    ),
  );

  it.effect(
    "creates and rotates a webhook channel with a signed check on the channel transport",
    () =>
      run((recorder) =>
        Effect.gen(function* () {
          const setup = yield* verifiedSite("hooks.example.com");
          const token = setup.token;
          const path = `${sites}/${setup.site.id}/channels`;
          const created = yield* call("POST", path, {
            token,
            body: {
              request_id: uuidV4Unsafe(),
              kind: "webhook",
              target: "https://hooks.example.net/in",
            },
          });
          expect(created).toMatchObject({
            status: 201,
            body: { channel: { kind: "webhook", status: "verified", target: "hooks.example.net" } },
          });
          const body = {
            channel: { id: text(at(created.body, "channel", "id")) },
            webhook_secret: text(at(created.body, "webhook_secret")),
          };
          expect(body.webhook_secret.length).toBeGreaterThan(20);
          const rotated = yield* call("POST", `${path}/${body.channel.id}/rotate-secret`, {
            token,
          });
          expect(rotated.status).toBe(200);
          expect(at(rotated.body, "webhook_secret")).not.toBe(body.webhook_secret);
          expect(Arr.map(yield* Ref.get(recorder.requests), (request) => request.purpose)).toEqual([
            "channel_check",
            "channel_check",
          ]);
          expect(
            (yield* call("POST", `${path}/${uuidV4Unsafe()}/rotate-secret`, { token })).status,
          ).toBe(404);
          expect((yield* call("DELETE", `${path}/${body.channel.id}`, { token })).status).toBe(204);
          expect((yield* call("DELETE", `${path}/${body.channel.id}`, { token })).status).toBe(404);
        }),
      ),
  );

  it.effect("answers 422 with inspect(changeset.errors) and 409 at the limit", () =>
    run(() =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("limits.example.com");
        const token = setup.token;
        const path = `${sites}/${setup.site.id}/channels`;
        const refused = (body: unknown) =>
          Effect.map(call("POST", path, { token, body }), (answer) => [
            answer.status,
            at(answer.body, "details"),
          ]);
        expect(
          yield* refused({ request_id: uuidV4Unsafe(), kind: "email", target: "nope" }),
        ).toEqual([422, '[target: {"must be a valid email address", []}]']);
        expect(
          yield* refused({
            request_id: uuidV4Unsafe(),
            kind: "webhook",
            target: "https://127.0.0.1/x",
          }),
        ).toEqual([422, '[target: {"is not allowed", []}]']);
        expect(
          yield* refused({ request_id: uuidV4Unsafe(), kind: "sms", target: "a@b.co" }),
        ).toEqual([
          422,
          '[kind: {"is invalid", []}, kind: {"can\'t be blank", [validation: :required]}]',
        ]);
        for (const index of Arr.range(1, 10)) {
          expect(
            (yield* call("POST", path, {
              token,
              body: { request_id: uuidV4Unsafe(), kind: "email", target: `o${index}@example.com` },
            })).status,
          ).toBe(201);
        }
        expect(
          (yield* call("POST", path, {
            token,
            body: { request_id: uuidV4Unsafe(), kind: "email", target: "o11@example.com" },
          })).body,
        ).toEqual(problemOf(path, 409, "channel_limit_exceeded", "Conflict"));
      }),
    ),
  );

  it.effect("answers 503 without the outbound transport", () =>
    run(
      () =>
        Effect.gen(function* () {
          const setup = yield* verifiedSite("no-transport.example.com");
          const created = yield* call("POST", `${sites}/${setup.site.id}/channels`, {
            token: setup.token,
            body: { request_id: uuidV4Unsafe(), kind: "email", target: "a@example.com" },
          });
          expect(created.status).toBe(503);
        }),
      { outbound: false },
    ),
  );
});

describe("without the runtime", () => {
  it.effect("reads still answer; a write answers 503 after the token check", () =>
    run(
      () =>
        Effect.gen(function* () {
          const setup = yield* verifiedSite("bare.example.com");
          const path = `${sites}/${setup.site.id}`;
          expect((yield* call("GET", path, { token: setup.token })).status).toBe(200);
          expect((yield* call("DELETE", path, { token: "iar_mon_wrong" })).status).toBe(404);
          expect((yield* call("DELETE", path, { token: setup.token })).status).toBe(503);
        }),
      { runtime: "none" },
    ),
  );
});

describe("events/subscribe", () => {
  const subscribe = (token: string, siteId: string) =>
    call("POST", "/mcp", {
      token,
      body: {
        jsonrpc: "2.0",
        id: 1,
        method: "events/subscribe",
        params: {
          name: "monitoring.regression",
          arguments: { site_id: siteId },
          delivery: {
            mode: "webhook",
            url: "https://hooks.example.net/mcp",
            secret: "whsec_c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0",
          },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      },
      headers: {
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "events/subscribe",
        "mcp-name": "monitoring.regression",
      },
    });

  it.effect("verifies the callback on its own transport and stores the subscription", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("events.example.com");
        yield* Ref.set(recorder.reply, "echo");
        const answer = yield* subscribe(setup.token, setup.site.id);
        expect(answer.status).toBe(200);
        expect(at(answer.body, "result")).toMatchObject({ cursor: null, truncated: false });
        expect(Arr.map(yield* Ref.get(recorder.requests), (request) => request.purpose)).toEqual([
          "callback_check",
        ]);
        const sql = yield* SqlClient.SqlClient;
        const rows =
          yield* sql`SELECT id FROM mcp_event_subscriptions WHERE monitored_site_id = ${setup.site.id}`;
        expect(rows).toHaveLength(1);
      }),
    ),
  );

  it.effect("answers the callback error of Phoenix when the receiver fails", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("events-fail.example.com");
        yield* Ref.set(recorder.reply, 500);
        const answer = yield* subscribe(setup.token, setup.site.id);
        expect(at(answer.body, "error")).toEqual({
          code: -32_015,
          message: "Callback verification failed",
          data: { reason: "http_5xx" },
        });
      }),
    ),
  );

  it.effect("accepts an upper-case site_id on events/subscribe and events/unsubscribe", () =>
    run((recorder) =>
      Effect.gen(function* () {
        const setup = yield* verifiedSite("events-upper.example.com");
        const upperId = Str.toUpperCase(setup.site.id);
        yield* Ref.set(recorder.reply, "echo");
        const sub = yield* subscribe(setup.token, upperId);
        expect(sub.status).toBe(200);
        expect(at(sub.body, "result")).toMatchObject({ cursor: null, truncated: false });

        const unsub = yield* call("POST", "/mcp", {
          token: setup.token,
          body: {
            jsonrpc: "2.0",
            id: 2,
            method: "events/unsubscribe",
            params: {
              name: "monitoring.regression",
              arguments: { site_id: upperId },
              delivery: {
                mode: "webhook",
                url: "https://hooks.example.net/mcp",
              },
              _meta: {
                "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                "io.modelcontextprotocol/clientCapabilities": {},
              },
            },
          },
          headers: {
            "mcp-protocol-version": "2026-07-28",
            "mcp-method": "events/unsubscribe",
            "mcp-name": "monitoring.regression",
          },
        });
        expect(unsub.status).toBe(200);
        expect(at(unsub.body, "result")).toMatchObject({ resultType: "complete" });
        const sql = yield* SqlClient.SqlClient;
        const rows =
          yield* sql`SELECT status FROM mcp_event_subscriptions WHERE monitored_site_id = ${setup.site.id}`;
        expect(rows).toEqual([{ status: "revoked" }]);
      }),
    ),
  );

  it.effect("gives the generic event error without the transport", () =>
    run(
      () =>
        Effect.gen(function* () {
          const setup = yield* verifiedSite("events-bare.example.com");
          const answer = yield* subscribe(setup.token, setup.site.id);
          expect(at(answer.body, "error", "code")).toBe(-32_603);
        }),
      { outbound: false },
    ),
  );
});
