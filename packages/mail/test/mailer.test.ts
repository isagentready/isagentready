import { expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import {
  isRetryableMail,
  MAIL_SENDER,
  Mailer,
  MailFailed,
  type OutgoingEmail,
} from "../src/Mailer.ts";

const email = (to: string): OutgoingEmail => ({
  to,
  from: MAIL_SENDER,
  subject: "Subject",
  text: "Text",
  html: "<p>Text</p>",
});

it("retries only a failure that a later attempt can fix", () => {
  for (const [reason, retryable] of [
    ["rate_limited", true],
    ["unavailable", true],
    ["timeout", true],
    ["rejected", false],
    ["failed", false],
  ] as const) {
    expect([reason, isRetryableMail(new MailFailed({ reason }))]).toEqual([reason, retryable]);
  }
});

it("sends from the product address on the sending subdomain", () => {
  expect(MAIL_SENDER).toEqual({ name: "IsAgentReady.com", address: "hello@send.isagentready.com" });
});

it.effect("records each sent e-mail and returns the failure of the test mailer", () =>
  Effect.gen(function* () {
    const sent = yield* Ref.make<ReadonlyArray<OutgoingEmail>>([]);
    const send = (to: string) =>
      Effect.gen(function* () {
        yield* (yield* Mailer).send(email(to));
      }).pipe(
        Effect.provide(
          Mailer.recording(sent, (mail) =>
            mail.to === "refused@example.com" ? new MailFailed({ reason: "rejected" }) : null,
          ),
        ),
      );
    yield* send("first@example.com");
    expect(yield* Effect.flip(send("refused@example.com"))).toEqual(
      new MailFailed({ reason: "rejected" }),
    );
    yield* send("second@example.com");
    yield* Effect.gen(function* () {
      yield* (yield* Mailer).send(email("third@example.com"));
    }).pipe(Effect.provide(Mailer.recording(sent)));
    expect(Arr.map(yield* Ref.get(sent), (mail) => mail.to)).toEqual([
      "first@example.com",
      "second@example.com",
      "third@example.com",
    ]);
  }),
);
