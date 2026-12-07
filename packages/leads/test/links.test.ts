import * as Str from "effect/String";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { TestClock } from "effect/testing";
import { LeadLinks } from "../src/Links.ts";
import fixture from "./fixtures/phoenix.json" with { type: "json" };

const key = (id: string, value: number) => ({ id, secret: new Uint8Array(32).fill(value) });
const legacy = Redacted.make(Str.repeat(8)("fixture:"));
const old = key("old", 18);
const active = key("new", 62);
const leadId = "f295849a-846b-42ca-ac2f-f577ce0c4434";
const requestId = "164cd761-4abd-4c79-8ebc-28fa03d9b003";
it.effect("uses separate purposes and preserves links across key rotation", () =>
  Effect.gen(function* () {
    const links = yield* LeadLinks;
    const claims = { purpose: "verify", leadId, requestId } as const;
    const token = yield* links.issue(claims);
    const optOut = yield* links.issue({ purpose: "unsubscribe", leadId });
    expect(yield* links.check("verify", token)).toEqual(claims);
    expect(yield* links.check("verify", "l1.missing")).toBe("invalid");
    expect(yield* links.check("unsubscribe", token)).toBe("invalid");
    expect(yield* links.check("unsubscribe", optOut)).toEqual({ purpose: "unsubscribe", leadId });
    expect(yield* links.check("verify", optOut)).toBe("invalid");
    expect(yield* links.check("verify", Str.replace(token, requestId, leadId))).toBe("invalid");
    const rotated = yield* Effect.service(LeadLinks).pipe(
      Effect.provide(LeadLinks.layer({ keys: [active, old] }, legacy)),
    );
    expect(yield* rotated.check("verify", token)).toEqual(claims);
    const newLink = yield* rotated.issue(claims);
    expect(yield* links.check("verify", newLink)).toBe("invalid");
    yield* TestClock.adjust(86_400_001);
    expect(yield* links.check("verify", token)).toBe("expired");
    expect(yield* links.check("unsubscribe", optOut)).toEqual({ purpose: "unsubscribe", leadId });
    yield* TestClock.setTime(1_798_761_600_000);
    expect(yield* links.check("unsubscribe", fixture.unsubscribe)).toEqual({
      purpose: "unsubscribe",
      leadId,
    });
    expect(yield* links.check("verify", fixture.verification)).toEqual({
      purpose: "email",
      leadId,
    });
    expect(yield* links.check("verify", fixture.request)).toEqual(claims);
    expect(yield* links.check("verify", fixture.unsubscribe)).toBe("invalid");
  }).pipe(Effect.provide(LeadLinks.layer({ keys: [old] }, legacy))),
);

it.effect(
  "rejects a future link and keeps the new verification link through the expiry instant",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(5000);
      const links = yield* LeadLinks;
      const claims = { purpose: "verify", leadId, requestId } as const;
      const token = yield* links.issue(claims);
      yield* TestClock.setTime(4999);
      expect(yield* links.check("verify", token)).toBe("invalid");
      yield* TestClock.setTime(86_405_000);
      expect(yield* links.check("verify", token)).toEqual(claims);
      yield* TestClock.adjust(1);
      expect(yield* links.check("verify", token)).toBe("expired");
    }).pipe(Effect.provide(LeadLinks.layer({ keys: [active] }, legacy))),
);
