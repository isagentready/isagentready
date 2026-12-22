import * as Str from "effect/String";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Base64Url from "effect/encoding/Base64Url";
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

/** A link body signed with a key, as `issue` signs it. Tests can sign bodies that `issue` never makes. */
const signLink = (secret: Uint8Array, body: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const hmac = yield* Effect.promise(() =>
      crypto.subtle.importKey(
        "raw",
        new Uint8Array(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      ),
    );
    const input = new TextEncoder().encode(`isagentready:lead-link:${body}`);
    const tag = yield* Effect.promise(() => crypto.subtle.sign("HMAC", hmac, input));
    return `${body}.${Base64Url.encode(new Uint8Array(tag))}`;
  });

it.effect("refuses a correctly signed link with a malformed field", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(5000);
    const links = yield* LeadLinks;
    const sign = (body: string) => signLink(active.secret, body);
    expect(
      yield* links.check("verify", yield* sign(`l1.new.verify.${leadId}.${requestId}.10`)),
    ).toEqual({ purpose: "verify", leadId, requestId });
    for (const [purpose, body] of [
      ["verify", `l1.new.verify.${leadId}.${requestId}.x10`],
      ["verify", `l1.new.verify.${leadId}.${requestId}.10x`],
      ["verify", `l1.new.verify.${leadId}.-.10`],
      ["unsubscribe", `l1.new.unsubscribe.${leadId}.${requestId}.10`],
    ] as const) {
      expect(yield* links.check(purpose, yield* sign(body))).toBe("invalid");
    }
  }).pipe(Effect.provide(LeadLinks.layer({ keys: [active] }, legacy))),
);

it.effect("refuses a tag in a second spelling of the same bytes", () =>
  Effect.gen(function* () {
    const links = yield* LeadLinks;
    const token = yield* links.issue({ purpose: "unsubscribe", leadId });
    // The last of 43 characters holds 2 unused bits. Another value of these bits decodes to the same tag.
    const last = Str.slice(-1)(token);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const alias = alphabet[Option.getOrThrow(Str.indexOf(last)(alphabet)) ^ 1] ?? "";
    const respelled = Str.slice(0, -1)(token) + alias;
    expect(Base64Url.decode(Str.slice(-43)(respelled))).toEqual(
      Base64Url.decode(Str.slice(-43)(token)),
    );
    expect(yield* links.check("unsubscribe", token)).toEqual({ purpose: "unsubscribe", leadId });
    expect(yield* links.check("unsubscribe", respelled)).toBe("invalid");
  }).pipe(Effect.provide(LeadLinks.layer({ keys: [active] }, legacy))),
);

it.effect("refuses a token that is not text or that is longer than 256 characters", () =>
  Effect.gen(function* () {
    // A key id of 126 characters gives a token of 256 characters at time 0.
    const ring = (id: string) => LeadLinks.layer({ keys: [{ ...active, id }] }, legacy);
    const verifyLink = (id: string) =>
      Effect.gen(function* () {
        const links = yield* LeadLinks;
        const token = yield* links.issue({ purpose: "verify", leadId, requestId });
        return { token, verdict: yield* links.check("verify", token) };
      }).pipe(Effect.provide(ring(id)));
    const longest = yield* verifyLink(Str.repeat(126)("k"));
    expect(longest.token).toHaveLength(256);
    expect(longest.verdict).toEqual({ purpose: "verify", leadId, requestId });
    const tooLong = yield* verifyLink(Str.repeat(127)("k"));
    expect(tooLong.token).toHaveLength(257);
    expect(tooLong.verdict).toBe("invalid");
    const links = yield* LeadLinks;
    for (const token of [undefined, null, 42, [longest.token]]) {
      expect(yield* links.check("verify", token)).toBe("invalid");
    }
  }).pipe(Effect.provide(LeadLinks.layer({ keys: [active] }, legacy))),
);
