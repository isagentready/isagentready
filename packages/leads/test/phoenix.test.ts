import * as Str from "effect/String";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { makePhoenixVerifier } from "../src/PhoenixUnsubscribe.ts";
import fixture from "./fixtures/phoenix.json" with { type: "json" };

it.effect("accepts a Phoenix unsubscribe link through its last millisecond", () =>
  Effect.gen(function* () {
    const verify = yield* makePhoenixVerifier(Redacted.make(Str.repeat(8)("fixture:")));
    const signed = 1_798_761_600_000;
    const expires = signed + 3650 * 86_400_000;
    const id = "f295849a-846b-42ca-ac2f-f577ce0c4434";
    expect(yield* verify("unsubscribe", fixture.unsubscribe, signed)).toEqual({
      leadId: id,
      requestId: null,
    });
    expect(yield* verify("unsubscribe", fixture.unsubscribe, expires)).toEqual({
      leadId: id,
      requestId: null,
    });
    expect(yield* verify("unsubscribe", fixture.unsubscribe, signed - 1)).toBeNull();
    expect(yield* verify("unsubscribe", fixture.unsubscribe, expires + 1)).toBe("expired");
    expect(yield* verify("verify", fixture.request, signed)).toEqual({
      leadId: id,
      requestId: "164cd761-4abd-4c79-8ebc-28fa03d9b003",
    });
    expect(yield* verify("verify", fixture.verification, signed)).toEqual({
      leadId: id,
      requestId: null,
    });
    expect(yield* verify("verify", fixture.verification, signed + 86_400_001)).toBe("expired");
    for (const token of [
      fixture.verification,
      fixture.bad_subject,
      fixture.bad_tuple,
      fixture.bad_time_type,
      fixture.bad_age_type,
      fixture.unsubscribe + "x",
      null,
      Str.repeat(4096)("x"),
    ]) {
      expect(yield* verify("unsubscribe", token, signed)).toBeNull();
    }
  }),
);
