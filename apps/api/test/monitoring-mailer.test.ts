import { describe, expect, it } from "@effect/vitest";
import { Mailer, type OutgoingEmail } from "@isagentready/mail/Mailer";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { resendMailerLayer } from "../src/monitoring/mailer.ts";

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const email: OutgoingEmail = {
  to: "owner@example.com",
  from: { name: "IsAgentReady.com", address: "hello@send.isagentready.com" },
  subject: "Subject",
  text: "Text",
  html: "<p>Text</p>",
  idempotencyKey: "outbox-1",
};

/** A reply of the provider: a status with the Resend body of that status, or a status and a body. */
type Reply = number | "hang" | { readonly status: number; readonly body: string };

const bodyOf = (reply: number): string =>
  reply >= 200 && reply <= 299 ? '{"id":"4ef9a417-02e9-4d39-ad75-9611e0fcc33c"}' : "{}";

const sendWith = (
  reply: Reply,
  seen: Array<HttpClientRequest.HttpClientRequest> = [],
  key: Option.Option<Redacted.Redacted<string>> = Option.some(Redacted.make("re_test")),
  message: OutgoingEmail = email,
) =>
  Effect.flatMap(Effect.service(Mailer), (mailer) => mailer.send(message)).pipe(
    Effect.provide(
      resendMailerLayer(key).pipe(
        Layer.provide(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              seen.push(request);
              if (reply === "hang") {
                return Effect.never;
              }
              const { status, body } =
                typeof reply === "number" ? { status: reply, body: bodyOf(reply) } : reply;
              return Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response(body, { status })),
              );
            }),
          ),
        ),
      ),
    ),
  );

describe("the Resend mailer", () => {
  it.effect("posts the e-mail with the key and the idempotency key", () =>
    Effect.gen(function* () {
      const seen: Array<HttpClientRequest.HttpClientRequest> = [];
      yield* sendWith(200, seen);
      const request = seen[0];
      expect(request?.url).toBe("https://api.resend.com/emails");
      expect(request?.method).toBe("POST");
      expect(request?.headers["authorization"]).toBe("Bearer re_test");
      expect(request?.headers["idempotency-key"]).toBe("outbox-1");
      const body = request?.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
      expect(Option.getOrUndefined(decodeJson(new TextDecoder().decode(body)))).toEqual({
        from: "IsAgentReady.com <hello@send.isagentready.com>",
        to: ["owner@example.com"],
        subject: "Subject",
        text: "Text",
        html: "<p>Text</p>",
      });
    }),
  );

  it.effect("maps each provider status to a retry reason", () =>
    Effect.gen(function* () {
      const reasonOf = (status: number) =>
        Effect.map(Effect.flip(sendWith(status)), (error) => error.reason);
      expect(yield* reasonOf(429)).toBe("rate_limited");
      expect(yield* reasonOf(500)).toBe("unavailable");
      expect(yield* reasonOf(503)).toBe("unavailable");
      expect(yield* reasonOf(400)).toBe("rejected");
      expect(yield* reasonOf(422)).toBe("rejected");
    }),
  );

  it.effect("fails with a timeout after 15 seconds", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.flip(sendWith("hang")));
      yield* TestClock.adjust(14_999);
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(2);
      expect((yield* Fiber.join(fiber)).reason).toBe("timeout");
    }),
  );

  it.effect("refuses a control character or an oversized field before the request", () =>
    Effect.gen(function* () {
      const refused = (message: OutgoingEmail) =>
        Effect.gen(function* () {
          const seen: Array<HttpClientRequest.HttpClientRequest> = [];
          const error = yield* Effect.flip(sendWith(200, seen, undefined, message));
          return [error.reason, seen.length];
        });
      const rejected = ["rejected", 0];
      expect(yield* refused({ ...email, to: "owner@example.com\r\nBcc: x@example.com" })).toEqual(
        rejected,
      );
      expect(yield* refused({ ...email, subject: "Subject\nBcc: x@example.com" })).toEqual(
        rejected,
      );
      expect(yield* refused({ ...email, subject: "Subject\u0000" })).toEqual(rejected);
      expect(yield* refused({ ...email, subject: "Subject\u0085" })).toEqual(rejected);
      expect(yield* refused({ ...email, to: `${Str.repeat(320)("a")}@example.com` })).toEqual(
        rejected,
      );
      expect(yield* refused({ ...email, subject: Str.repeat(999)("s") })).toEqual(rejected);
      expect(yield* refused({ ...email, text: Str.repeat(262_145)("t") })).toEqual(rejected);
      expect(yield* refused({ ...email, html: Str.repeat(262_145)("h") })).toEqual(rejected);
    }),
  );

  it.effect("accepts a 998-byte subject and rejects the next byte", () =>
    Effect.gen(function* () {
      const subject = Str.repeat(499)("é");
      const seen: Array<HttpClientRequest.HttpClientRequest> = [];
      yield* sendWith(200, seen, undefined, { ...email, subject });
      const error = yield* Effect.flip(
        sendWith(200, seen, undefined, { ...email, subject: `${subject}a` }),
      );
      expect(error.reason).toBe("rejected");
      expect(seen).toHaveLength(1);
    }),
  );

  it.effect("requires the id of a 2xx answer", () =>
    Effect.gen(function* () {
      for (const body of ["{}", "", '{"id":""}', "not json"]) {
        const error = yield* Effect.flip(sendWith({ status: 200, body }));
        expect(error.reason).toBe("unavailable");
      }
      yield* sendWith({ status: 200, body: '{"id":"4ef9a417-02e9-4d39-ad75-9611e0fcc33c"}' });
    }),
  );

  it.effect("retries a concurrent request with the same idempotency key", () =>
    Effect.gen(function* () {
      const reasonOf = (name: string) =>
        Effect.map(
          Effect.flip(
            sendWith({ status: 409, body: `{"statusCode":409,"name":"${name}","message":"x"}` }),
          ),
          (error) => error.reason,
        );
      expect(yield* reasonOf("concurrent_idempotent_requests")).toBe("unavailable");
      expect(yield* reasonOf("invalid_idempotent_request")).toBe("rejected");
    }),
  );

  it.effect("gives each message its own idempotency key", () =>
    Effect.gen(function* () {
      const keyOf = (message: OutgoingEmail) =>
        Effect.gen(function* () {
          const seen: Array<HttpClientRequest.HttpClientRequest> = [];
          yield* sendWith(200, seen, undefined, message);
          return seen[0]?.headers["idempotency-key"];
        });
      const plain = { ...email, idempotencyKey: undefined };
      const first = yield* keyOf(plain);
      expect(first).toMatch(/^message-[0-9a-f]{64}$/u);
      expect(yield* keyOf(plain)).toBe(first);
      expect(yield* keyOf({ ...plain, text: "Other text" })).not.toBe(first);
      expect(yield* keyOf({ ...plain, to: "other@example.com" })).not.toBe(first);
      expect(yield* keyOf({ ...plain, from: { ...plain.from, name: "Monitoring" } })).not.toBe(
        first,
      );
      expect(yield* keyOf({ ...plain, text: "a", html: "b\u0000c" })).not.toBe(
        yield* keyOf({ ...plain, text: "a\u0000b", html: "c" }),
      );
      expect(yield* keyOf(email)).toBe("outbox-1");
    }),
  );

  it.effect("fails as retryable and logs the setting when no API key is set", () =>
    Effect.gen(function* () {
      const seen: Array<HttpClientRequest.HttpClientRequest> = [];
      const lines: Array<string> = [];
      const logger = Logger.make(({ message }) => {
        lines.push(globalThis.String(message));
      });
      const error = yield* Effect.flip(sendWith(200, seen, Option.none())).pipe(
        Effect.provide(Logger.layer([logger])),
      );
      expect(error.reason).toBe("unavailable");
      expect(seen).toHaveLength(0);
      expect(Arr.join(lines, "\n")).toContain("RESEND_API_KEY");
    }),
  );

  it.effect("forwards valid RFC 8058 unsubscribe headers and rejects malformed ones", () =>
    Effect.gen(function* () {
      const seen: Array<HttpClientRequest.HttpClientRequest> = [];
      const headers = {
        "List-Unsubscribe": "<https://isagentready.com/en/unsubscribe/l1.token>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" as const,
      };
      yield* sendWith(200, seen, undefined, { ...email, headers });
      expect(seen).toHaveLength(1);
      const body = seen[0]?.body._tag === "Uint8Array" ? seen[0].body.body : new Uint8Array();
      expect(Option.getOrUndefined(decodeJson(new TextDecoder().decode(body)))).toMatchObject({
        headers,
      });

      const badCases: ReadonlyArray<NonNullable<OutgoingEmail["headers"]>> = [
        {
          "List-Unsubscribe": "<http://isagentready.com/en/unsubscribe/token>",
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        {
          "List-Unsubscribe": "https://isagentready.com/en/unsubscribe/token",
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
        {
          "List-Unsubscribe": "<https://isagentready.com/en/unsubscribe/token>\r\nX-Injected: 1",
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      ];
      for (const badHeaders of badCases) {
        const error = yield* Effect.flip(
          sendWith(200, seen, undefined, { ...email, headers: badHeaders }),
        );
        expect(error.reason).toBe("rejected");
      }
      expect(seen).toHaveLength(1);
    }),
  );
});
