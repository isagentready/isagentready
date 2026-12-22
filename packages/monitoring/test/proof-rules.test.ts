/**
 * The limits of an ownership proof: the exact response and DNS record that
 * prove a site, and the writes of a recheck.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Str from "effect/String";
import {
  BodyTooLarge,
  CrossOriginRedirect,
  InvalidPort,
  InvalidRedirect,
  InvalidScheme,
  InvalidUrl,
  MissingHost,
  PostRedirectNotAllowed,
  PrivateAddress,
  RedirectDowngrade,
  RedirectLoop,
  TooManyRedirects,
  TransportError,
  UrlHasCredentials,
} from "@isagentready/outbound-transport/errors";
import { utf8 } from "../src/Crypto.ts";
import {
  type DnsAnswer,
  DnsLookupFailed,
  DnsResolver,
  lookupProofFailure,
  parseDnsJson,
  parseTxtData,
  recordName,
  txtValues,
  verifyDnsProof,
} from "../src/DnsOwnership.ts";
import {
  checkProofResponse,
  deriveChallenge,
  ownershipEpisodeKey,
  recheckChange,
  siteChallenge,
  transportProofFailure,
  unicodeTrim,
} from "../src/Ownership.ts";
import { testSecrets } from "../src/Secrets.ts";
import { DAY } from "./fixtures.ts";

const QUERY = "_isagentready.example.com";

const txt = (name: string, ...chunks: ReadonlyArray<string>) => ({
  name,
  type: 16,
  class: 1,
  data: Arr.map(chunks, utf8),
});
const noerror = (...records: DnsAnswer["records"]): DnsAnswer => ({ rcode: "noerror", records });
const values = (...found: ReadonlyArray<string>) => ({ ok: true, values: found });

describe("Proof file", () => {
  const PROOF = "https://proof.example.com/.well-known/isagentready-verification.txt";
  const check = (
    input: {
      readonly finalUrl?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly status?: number;
      readonly domain?: string;
      readonly expiresAt?: number;
    } = {},
  ) =>
    checkProofResponse({
      challengeExpiresAt: input.expiresAt ?? 100,
      domain: input.domain ?? "proof.example.com",
      response: {
        status: input.status ?? 200,
        headers: input.headers ?? { "content-type": "text/plain" },
        body: utf8("challenge"),
        finalUrl: input.finalUrl ?? PROOF,
      },
      now: 99,
      expected: "challenge",
    });

  it("accepts both content types in any letter case and with parameters", () => {
    for (const type of ["application/octet-stream", " Text/Plain ; charset=utf-8", "TEXT/PLAIN"]) {
      expect([type, check({ headers: { "content-type": type } })]).toEqual([type, undefined]);
    }
    expect(check({ headers: {} })).toBe("invalid_content_type");
    expect(check({ headers: { "content-type": "" } })).toBe("invalid_content_type");
  });

  it("compares the host without the letter case and refuses each other URL", () => {
    expect(check({ domain: "Proof.Example.com" })).toBeUndefined();
    expect(check({ finalUrl: `${PROOF}#part` })).toBe("invalid_proof_url");
    expect(check({ finalUrl: `${PROOF}?a=1` })).toBe("invalid_proof_url");
    expect(check({ finalUrl: "not a url" })).toBe("invalid_proof_url");
    expect(check({ domain: "not a host" })).toBe("cross_host_redirect");
    expect(check({ status: 204 })).toBe("invalid_status");
  });

  it("refuses a correct file from the expiry of its challenge on", () => {
    expect(Arr.map([100, 99, 98, 0], (expiresAt) => check({ expiresAt }))).toEqual([
      undefined,
      "challenge_expired",
      "challenge_expired",
      "challenge_expired",
    ]);
  });

  it.effect("derives the same challenge as before, so a published file stays valid", () =>
    Effect.gen(function* () {
      const derive = (kind: "site" | "pending_setup") =>
        deriveChallenge(testSecrets.challengeKey, { kind, id: "s", version: 1 });
      // HMAC-SHA256 of "s:1" and of "pending:s:1" with 32 bytes of value 3.
      expect([yield* derive("site"), yield* derive("pending_setup")]).toEqual([
        "isagentready-domain-verification=Yo_HI6WkYncrKv2AFTWz9IoZFR_HyD2_cGRqVG0hDb4",
        "isagentready-domain-verification=ml4YTJ26DubGm4-xrdtnNB-roYsRyYmrMo4FnYrUgow",
      ]);
    }),
  );

  it("trims all white space at both ends of a proof and none inside it", () => {
    expect(unicodeTrim("\u2003\n a \u00a0 b\t\u3000 ")).toBe("a \u00a0 b");
  });

  it("tells an unsafe target apart from an outage and a large body", () => {
    expect(transportProofFailure(new BodyTooLarge({ limit: 16_384 }))).toBe("invalid_proof");
    for (const error of [
      new CrossOriginRedirect(),
      new InvalidPort(),
      new InvalidRedirect(),
      new InvalidScheme(),
      new InvalidUrl(),
      new MissingHost(),
      new PostRedirectNotAllowed(),
      new PrivateAddress(),
      new RedirectDowngrade(),
      new RedirectLoop(),
      new TooManyRedirects(),
      new UrlHasCredentials(),
    ]) {
      expect([error._tag, transportProofFailure(error)]).toEqual([error._tag, "unsafe_target"]);
    }
    expect(transportProofFailure(new TransportError({ reason: "timeout" }))).toBe(
      "temporarily_unavailable",
    );
  });

  it.effect("uses the stored challenge and derives one only when none is stored", () =>
    Effect.gen(function* () {
      const site = { id: "s", ownership_token_version: 1 };
      const of = (stored: string | null) =>
        siteChallenge(testSecrets.challengeKey, { ...site, ownership_challenge: stored });
      expect(yield* of("stored")).toBe("stored");
      const derived = yield* of(null);
      expect(derived).toMatch(/^isagentready-domain-verification=/);
      expect(yield* of("")).toBe(derived);
    }),
  );
});

describe("Recheck writes", () => {
  const site = {
    id: "s",
    status: "verified" as const,
    ownership_token_version: 1,
    ownership_method: "file" as const,
    ownership_checked_at: 5,
    ownership_verified_at: 1,
    challenge_expires_at: 1000,
    ownership_failure_count: 2,
    ownership_failed_at: null,
  };
  const failure = { kind: "exact_failure", reason: "invalid_proof" } as const;

  it.effect("writes one event and one alert with the same key for a loss", () =>
    Effect.gen(function* () {
      const eventKey = yield* ownershipEpisodeKey(site, "lost");
      expect(yield* recheckChange(site, failure, 60)).toEqual({
        kind: "ownership_lost",
        changes: {
          status: "ownership_lost",
          ownership_checked_at: 60,
          ownership_failure_count: 3,
          ownership_failed_at: 60,
          schedule: null,
          next_run_at: null,
          deferred_scheduled_for: null,
        },
        event: { kind: "ownership_lost", eventKey, data: {} },
        alert: {
          eventKey,
          payload: { schema_version: "1", site_id: "s", event: "ownership_lost" },
        },
      });
    }),
  );

  it.effect("adds no second event or alert after a loss", () =>
    Effect.gen(function* () {
      const change = yield* recheckChange(
        { ...site, status: "ownership_lost", ownership_failure_count: 3 },
        failure,
        70,
      );
      expect(change).toMatchObject({
        kind: "update",
        changes: { status: "ownership_lost", ownership_failure_count: 4 },
        events: [],
      });
    }),
  );

  it.effect("records a regained ownership with its method, and nothing for a renewal", () =>
    Effect.gen(function* () {
      const events = (fields: Partial<Parameters<typeof recheckChange>[0]>) =>
        Effect.map(recheckChange({ ...site, ...fields }, { kind: "verified" }, 80), (change) =>
          change.kind === "update" ? change.events : [change.kind],
        );
      expect(yield* events({ status: "pending", ownership_method: "dns" })).toMatchObject([
        { kind: "ownership_verified", data: { method: "dns" } },
      ]);
      expect(yield* events({ status: "ownership_lost" })).toMatchObject([
        { kind: "ownership_verified", data: { method: "file" } },
      ]);
      expect([yield* events({}), yield* events({ status: "paused" })]).toEqual([[], []]);
      const failed = { ...site, ownership_failed_at: 70 };
      expect(yield* recheckChange(failed, { kind: "verified" }, 80)).toEqual({
        kind: "update",
        changes: {
          status: "verified",
          ownership_verified_at: 80,
          ownership_checked_at: 80,
          ownership_expires_at: 80 + 30 * DAY,
          challenge_expires_at: 80 + 30 * DAY,
          ownership_failure_count: 0,
          ownership_failed_at: null,
        },
        events: [],
      });
    }),
  );

  it.effect("gives each episode its own key, also without a time", () =>
    Effect.gen(function* () {
      const untimed = {
        ...site,
        ownership_checked_at: null,
        ownership_verified_at: null,
        challenge_expires_at: null,
      };
      const keys = [
        yield* ownershipEpisodeKey(site, "lost"),
        yield* ownershipEpisodeKey(site, "verified"),
        yield* ownershipEpisodeKey({ ...site, ownership_checked_at: 6 }, "lost"),
        yield* ownershipEpisodeKey({ ...site, ownership_checked_at: null }, "lost"),
        yield* ownershipEpisodeKey(
          { ...site, ownership_checked_at: null, ownership_verified_at: null },
          "lost",
        ),
        yield* ownershipEpisodeKey(untimed, "lost"),
        yield* ownershipEpisodeKey({ ...untimed, ownership_failure_count: 3 }, "lost"),
        yield* ownershipEpisodeKey({ ...site, ownership_token_version: 2 }, "lost"),
      ];
      expect(new Set(keys).size).toBe(keys.length);
    }),
  );
});

describe("DNS names", () => {
  it("accepts a host at the length limits and refuses one above them", () => {
    const label = Str.repeat(63)("a");
    expect(recordName(`${label}.example`)).toBe(`_isagentready.${label}.example`);
    expect(recordName(`${label}a.example`)).toBeUndefined();
    // "_isagentready." has 14 bytes; the limit of the name is 253 bytes.
    const host = (last: number) => Arr.join([label, label, label, Str.repeat(last)("b")], ".");
    expect(recordName(host(47))).toHaveLength(253);
    expect(recordName(host(48))).toBeUndefined();
  });

  it("refuses an empty host and each form of the separator inside a label", () => {
    for (const domain of ["", ".", "example.com..", "a．example", "a｡example", "a/b.example"]) {
      expect([domain, recordName(domain)]).toEqual([domain, undefined]);
    }
    expect(recordName("a-b.example")).toBe("_isagentready.a-b.example");
    expect(recordName("bad-.example")).toBeUndefined();
  });
});

describe("DNS answers", () => {
  it("counts only a TXT record of class IN for the exact name in any letter case", () => {
    expect(txtValues(QUERY, noerror(txt("_IsAgentReady.Example.COM.", "x")))).toEqual(values("x"));
    expect(txtValues(QUERY, noerror({ ...txt(QUERY, "x"), class: 3 }))).toEqual(values());
    expect(txtValues(QUERY, noerror({ ...txt(QUERY, "x"), type: 99 }))).toEqual(values());
    expect(txtValues(QUERY, noerror(txt("other.example.com", "x"), txt(QUERY, "y")))).toEqual(
      values("y"),
    );
    expect(txtValues(QUERY, noerror(txt("", "x")))).toEqual({
      ok: false,
      reason: "malformed_response",
    });
  });

  it("accepts an answer at each limit", () => {
    const answers = Arr.makeBy(32, () => txt(QUERY, "x"));
    expect(txtValues(QUERY, noerror(...answers))).toEqual(values(...Arr.makeBy(32, () => "x")));
    const chunks = Arr.makeBy(32, () => "x");
    expect(txtValues(QUERY, noerror(txt(QUERY, ...chunks)))).toEqual(values(Str.repeat(32)("x")));
    const full = [...Arr.makeBy(4, () => Str.repeat(255)("x")), "xxxx"];
    expect(txtValues(QUERY, noerror(txt(QUERY, ...full)))).toEqual(values(Str.repeat(1024)("x")));
    expect(txtValues(QUERY, noerror(txt(QUERY, ...full, "x")))).toEqual({
      ok: false,
      reason: "answer_too_large",
    });
  });

  it("maps each response code of the JSON form and refuses another body", () => {
    return Effect.runPromise(
      Effect.gen(function* () {
        const rcodes = [];
        for (const status of [0, 1, 2, 3, 5]) {
          rcodes.push((yield* parseDnsJson(`{"Status":${status}}`))?.rcode);
        }
        expect(rcodes).toEqual(["noerror", "other", "servfail", "nxdomain", "refused"]);
        expect(yield* parseDnsJson('{"Answer":[]}')).toBeUndefined();
        const named = (length: number) =>
          parseDnsJson(
            `{"Status":0,"Answer":[{"name":"${Str.repeat(length)("a")}","type":5,"data":"x"}]}`,
          );
        expect((yield* named(254))?.records).toHaveLength(1);
        expect(yield* named(255)).toBeUndefined();
      }),
    );
  });

  it("reads the escapes, the spaces and the Unicode text of TXT data", () => {
    const decode = (text: string) => {
      const chunks = parseTxtData(text);
      return chunks === undefined
        ? undefined
        : Arr.map(chunks, (chunk) => new TextDecoder().decode(chunk));
    };
    expect(decode('"a"  "b"')).toEqual(["a", "b"]);
    expect(decode('""')).toEqual([""]);
    expect(decode("")).toEqual([]);
    expect(decode('"\\065\\\\\\"z"')).toEqual(['A\\"z']);
    // A number above 255 is no byte: only its first digit is escaped.
    expect(decode('"\\256"')).toEqual(["256"]);
    expect(parseTxtData('"\\255"')).toEqual([Uint8Array.from([255])]);
    expect(decode('"é😀x\uffffy"')).toEqual(["é😀x\uffffy"]);
    for (const text of ['"open', '"open\\', "bare", '"a" b', '"a\\"', 'bare"']) {
      expect([text, decode(text)]).toEqual([text, undefined]);
    }
  });
});

describe("DNS proof", () => {
  const verify = (
    lookup: DnsResolver["Service"]["lookupTxt"],
    input: { readonly domain?: string; readonly expiresAt?: number | null } = {},
  ) =>
    verifyDnsProof({
      domain: input.domain ?? "example.com",
      challengeExpiresAt: input.expiresAt === undefined ? 100 : input.expiresAt,
      expected: "proof",
      now: 99,
    }).pipe(Effect.provideService(DnsResolver, { lookupTxt: lookup }));

  it.effect("asks for the exact name and for one random sibling name", () =>
    Effect.gen(function* () {
      const names = yield* Ref.make<ReadonlyArray<string>>([]);
      const lookup = (name: string) =>
        Effect.as(
          Ref.update(names, (list) => [...list, name]),
          name === QUERY ? noerror(txt(QUERY, "proof")) : noerror(txt(name, "other")),
        );
      let draws = 0;
      const random = SecureRandom.make((size) => new Uint8Array(size).fill(++draws));
      const twice = Effect.all([verify(lookup), verify(lookup)]).pipe(
        Effect.provideService(SecureRandom.SecureRandom, random),
      );
      expect(yield* twice).toEqual([{ ok: true }, { ok: true }]);
      expect(yield* Ref.get(names)).toEqual([
        QUERY,
        "_isagentready-0101010101010101.example.com",
        QUERY,
        "_isagentready-0202020202020202.example.com",
      ]);
    }),
  );

  it.effect("sends no query for an expired challenge or a host without a valid name", () =>
    Effect.gen(function* () {
      const never = () => Effect.die("no query");
      const expired = { ok: false, reason: "expired" };
      expect(yield* verify(never, { expiresAt: null })).toEqual(expired);
      expect(yield* verify(never, { expiresAt: 99 })).toEqual(expired);
      expect(yield* verify(never, { domain: "bad_label.example" })).toEqual({
        ok: false,
        reason: "unsafe_target",
      });
      expect(lookupProofFailure("invalid_record_name")).toBe("unsafe_target");
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );

  it.effect("treats a missing name as an outage, not as a missing record", () =>
    Effect.gen(function* () {
      expect(yield* verify(() => Effect.succeed({ rcode: "nxdomain", records: [] }))).toEqual({
        ok: false,
        reason: "temporarily_unavailable",
      });
      expect(
        yield* verify(() => Effect.fail(new DnsLookupFailed({ reason: "resolver_failure" }))),
      ).toEqual({ ok: false, reason: "temporarily_unavailable" });
    }).pipe(Effect.provide(SecureRandom.layerWebCrypto)),
  );
});
