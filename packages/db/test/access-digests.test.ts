import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import {
  accessDigests,
  digestMatch,
  type DigestKeyRing,
  parseDigestKeys,
  signAccessDigest,
} from "../src/AccessDigests.ts";
import { MonitoringAccess } from "../src/MonitoringAccess.ts";
import { MonitoringAccessFlows } from "../src/MonitoringAccessFlows.ts";
import { Scanning } from "../src/Scanning.ts";
import { monitoredSite, website } from "./support/fixtures.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(
  Layer.merge(
    MonitoringAccessFlows.layer.pipe(Layer.provideMerge(MonitoringAccess.layer)),
    Scanning.layer,
  ),
);
const secret = (byte: number): string => Base64Url.encode(new Uint8Array(32).fill(byte));
const ring = (text: string): DigestKeyRing => Result.getOrThrow(parseDigestKeys(text));

describe("parseDigestKeys", () => {
  it("reads a key list and refuses a bad one without the key material", () => {
    expect(
      Result.map(parseDigestKeys(`k2:${secret(2)}, k1:${secret(1)}`), (r) =>
        Arr.map(r.keys, (k) => k.id),
      ),
    ).toEqual(Result.succeed(["k2", "k1"]));
    for (const bad of [
      "",
      "K1:x",
      `k1:${Str.slice(secret(1), 0, 20)}`,
      `k1:${secret(1)},k1:${secret(2)}`,
    ]) {
      const parsed = parseDigestKeys(bad);
      expect(Result.isFailure(parsed)).toBe(true);
      expect(Result.isFailure(parsed) && Str.includes(secret(1))(parsed.failure.message)).toBe(
        false,
      );
    }
  });
});

describe("parseDigestKeys messages", () => {
  const messageOf = (text: string) =>
    Result.match(parseDigestKeys(text), {
      onSuccess: () => null,
      onFailure: (error) => error.message,
    });

  it("names the entry with a bad key identifier", () => {
    for (const id of ["", "K2", "-k2", "k 2", "k2!", Str.repeat(33)("k")]) {
      expect([id, messageOf(`k1:${secret(1)},${id}:${secret(2)}`)]).toEqual([
        id,
        "entry 2: the key identifier is not valid",
      ]);
    }
    expect(messageOf(`k1:${secret(1)},k1:${secret(2)}`)).toBe(
      "entry 2: the key identifier k1 repeats",
    );
  });

  it("names the entry with a short or absent secret, and an empty list", () => {
    const bad = "entry 1: the secret must be base64url with at least 32 bytes";
    const short = Base64Url.encode(new Uint8Array(31));
    expect(Arr.map(["k1", "k1:", `k1:${short}`, "k1:%"], messageOf)).toEqual([bad, bad, bad, bad]);
    expect(Arr.map(["", " , "], messageOf)).toEqual([
      "the key list is empty",
      "the key list is empty",
    ]);
  });

  it("accepts the longest identifier, a longer secret and an empty entry", () => {
    const id = Str.repeat(32)("k");
    const long = Base64Url.encode(new Uint8Array(33));
    expect(Arr.map(ring(`${id}:${long},,k_2-a:${secret(2)},`).keys, (key) => key.id)).toEqual([
      id,
      "k_2-a",
    ]);
  });
});

describe("digestMatch", () => {
  // `sql.or([])` returns `1=1`, so an empty digest list needs its own condition.
  it.effect("matches no row without a digest", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const digest = yield* signAccessDigest(ring(`k1:${secret(1)}`), "owner@example.com");
      const stored = sql`(SELECT 'k1' AS key_id, ${digest.digest} AS digest)`;
      const rows = (digests: ReadonlyArray<typeof digest>) =>
        sql`SELECT key_id FROM ${stored} WHERE ${digestMatch(sql, "key_id", "digest", digests)}`;
      expect(yield* rows([digest])).toEqual([{ key_id: "k1" }]);
      expect(yield* rows([])).toEqual([]);
    }).pipe(Effect.provide(layer)),
  );
});

describe("access digests with key identifiers", () => {
  /** A site whose access e-mail digest was made with `stored`, and a site reauthentication request. */
  const reauth = (stored: DigestKeyRing, verifying: DigestKeyRing, keyIdOverride?: string) =>
    Effect.gen(function* () {
      const access = yield* MonitoringAccess;
      const flows = yield* MonitoringAccessFlows;
      const sql = yield* SqlClient.SqlClient;
      const siteId = yield* monitoredSite((yield* website("a.example")).id);
      const digest = yield* signAccessDigest(stored, "owner@example.com");
      yield* sql`UPDATE monitored_sites SET access_email = 'owner@example.com',
        access_email_key = 'owner@example.com', access_email_digest = ${digest.digest},
        access_email_digest_key_id = ${keyIdOverride ?? digest.keyId} WHERE id = ${siteId}`;
      const signing = yield* signAccessDigest(verifying, "owner@example.com");
      const request = yield* access.issueSubjectRequest({
        subject: { kind: "site", id: siteId },
        purpose: "reauth",
        email: "owner@example.com",
        emailDigest: signing,
        tokenDigest: new Uint8Array(32).fill(9),
        expiresAt: 800_000,
      });
      yield* access.activateRequest(request.id);
      return yield* Effect.result(
        flows.consume({
          requestId: request.id,
          email: "owner@example.com",
          emailDigest: signing,
          digests: yield* accessDigests(verifying, "owner@example.com"),
          session: {
            id: "session-1",
            tokenDigest: new Uint8Array(32).fill(8),
            idleExpiresAt: 900_000,
            expiresAt: 900_000,
          },
          clause: { kind: "site_reauth", siteId },
        }),
      );
    });

  // After a rotation the new key signs, and the old key still verifies.
  it.effect("verifies a digest of the old key after a rotation", () =>
    Effect.gen(function* () {
      const result = yield* reauth(
        ring(`k1:${secret(1)}`),
        ring(`k2:${secret(2)},k1:${secret(1)}`),
      );
      expect(result._tag).toBe("Success");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fails closed on a key identifier that the ring does not hold", () =>
    Effect.gen(function* () {
      const removed = yield* reauth(ring(`k1:${secret(1)}`), ring(`k2:${secret(2)}`));
      expect(removed._tag).toBe("Failure");
    }).pipe(Effect.provide(layer)),
  );

  // The same digest bytes with another key identifier do not match.
  it.effect("does not match a digest under another key identifier", () =>
    Effect.gen(function* () {
      const relabeled = yield* reauth(ring(`k1:${secret(1)}`), ring(`k1:${secret(1)}`), "k9");
      expect(relabeled._tag).toBe("Failure");
    }).pipe(Effect.provide(layer)),
  );
});
