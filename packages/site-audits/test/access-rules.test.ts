/** The access grants and links: key rotation, the token form and the age limits. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import {
  authorizationHash,
  ownerHash,
  signAccessLink,
  signAccessToken,
  verifyAccessLink,
  verifyAccessToken,
} from "../src/Access.ts";
import { constantTimeEqual } from "../src/Crypto.ts";
import { InvalidOwnerToken, OrderNotFound } from "../src/Errors.ts";
import { accessKeys } from "./support/layers.ts";

const issued = 1_000_000_000_000;
const yearMillis = 31_536_000_000;
const dayMillis = 86_400_000;
const grantOf = { orderId: "order", ownerHash: "hash" };
const [newest, older] = accessKeys.keys;
const olderRing = { keys: [older ?? newest] } as const;

describe("constantTimeEqual", () => {
  it("never matches texts of another byte size", () => {
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "a")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(true);
  });
});

describe("the access grant", () => {
  it.effect("keeps a grant of an older key of the ring valid", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(issued);
      const grant = yield* signAccessToken(olderRing, "order", "hash");
      expect(Str.startsWith(grant, "sa1.k0.")).toBe(true);
      expect(yield* verifyAccessToken(accessKeys, grant)).toEqual(Option.some(grantOf));
      const link = yield* signAccessLink(olderRing, "order", "hash");
      expect(Str.startsWith(link, "sal1.k0.")).toBe(true);
      expect(yield* verifyAccessLink(accessKeys, link)).toEqual(Option.some(grantOf));
    }),
  );

  it.effect("refuses a grant with another number of parts or without its signature", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(issued);
      const grant = yield* signAccessToken(accessKeys, "order", "hash");
      const unsigned = `${Arr.join(Arr.take(Str.split(grant, "."), 3), ".")}.`;
      for (const token of [`${grant}.extra`, unsigned, Str.slice(0, -1)(grant)]) {
        expect(yield* verifyAccessToken(accessKeys, token)).toEqual(Option.none());
      }
    }),
  );

  it.effect("keeps a grant for one year and a link for 24 hours, to the millisecond", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(issued);
      const grant = yield* signAccessToken(accessKeys, "order", "hash");
      const link = yield* signAccessLink(accessKeys, "order", "hash");
      expect(yield* verifyAccessToken(accessKeys, link)).toEqual(Option.none());
      expect(yield* verifyAccessLink(accessKeys, grant)).toEqual(Option.none());
      yield* TestClock.setTime(issued + dayMillis);
      expect(yield* verifyAccessLink(accessKeys, link)).toEqual(Option.some(grantOf));
      yield* TestClock.setTime(issued + dayMillis + 1);
      expect(yield* verifyAccessLink(accessKeys, link)).toEqual(Option.none());
      yield* TestClock.setTime(issued + yearMillis);
      expect(yield* verifyAccessToken(accessKeys, grant)).toEqual(Option.some(grantOf));
      yield* TestClock.setTime(issued + yearMillis + 1);
      expect(yield* verifyAccessToken(accessKeys, grant)).toEqual(Option.none());
    }),
  );
});

describe("authorizationHash", () => {
  it.effect("proves the hash of a grant for its own order only, else the hash of the token", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(issued);
      const grant = yield* signAccessToken(accessKeys, "order", "hash");
      expect(yield* authorizationHash(accessKeys, "order", grant)).toBe("hash");
      expect(yield* Effect.flip(authorizationHash(accessKeys, "other", grant))).toEqual(
        new OrderNotFound(),
      );
      const owner = Str.repeat("o", 32);
      expect(yield* authorizationHash(accessKeys, "order", owner)).toBe(yield* ownerHash(owner));
      for (const token of [Str.repeat("o", 31), Str.repeat("o", 4097)]) {
        expect(yield* Effect.flip(authorizationHash(accessKeys, "order", token))).toEqual(
          new InvalidOwnerToken(),
        );
      }
    }),
  );
});
