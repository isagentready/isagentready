/**
 * The decisions that the mutation sample found without a test: limits at
 * their exact boundary, the decode of URL parameters, the stored time and
 * the race of the site check.
 */
import { Discoverability } from "@isagentready/db/Discoverability";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { decodeJsonLiterals } from "@isagentready/scanner/json";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { canonicalJson, type Tree } from "../src/Canonical.ts";
import {
  DiscoverabilityNotFound,
  ImportConflict,
  ImportReason,
  ImportRefused,
} from "../src/Errors.ts";
import { importObservations } from "../src/Imports.ts";
import { checkPayload, maxBodyBytes } from "../src/Payload.ts";
import { preflight } from "../src/Preflight.ts";

const encoder = new TextEncoder();
const now = Date.UTC(2026, 11, 2, 12);
const nowMicros = BigInt(now) * 1000n;

const repeat = (count: number, text: string): string => Str.padEnd(count * text.length, text)("");

interface Fields {
  readonly requestId?: string;
  readonly locale?: string;
  readonly provenance?: string;
  readonly citationUrl?: string;
  readonly observedAt?: string;
}

/** A payload text with one `brand_discovery` observation on `example.com`. */
const payloadText = (fields: Fields = {}): string =>
  `{"request_id":"${fields.requestId ?? "4d0e6c33-7f44-4a5c-9e1d-2b3c4d5e6f70"}","schema_version":"1","provider":"p","model":"m","locale":"${fields.locale ?? "en"}","provenance":${fields.provenance ?? `{"a":"b"}`},"observations":[{"probe_key":"brand_discovery","status":"found","citation_url":"${fields.citationUrl ?? "https://example.com/"}","evidence_source":"manual_review","observed_at":"${fields.observedAt ?? "2026-12-02T11:00:00Z"}"}]}`;

const check = (text: string) => checkPayload(encoder.encode(text), "example.com", nowMicros);

const outcome = (text: string): string => {
  const checked = check(text);
  return Result.isFailure(checked) ? checked.failure : "ok";
};

const tree = (text: string): Tree => {
  const decoded = decodeJsonLiterals(text);
  return Result.isSuccess(decoded) ? decoded.success : null;
};

describe("URL parameters", () => {
  it("decodes a %39 escape to the digit 9 before the credential check", () => {
    expect(outcome(payloadText({ citationUrl: "https://example.com/?n=sk-%39abcdefgh" }))).toBe(
      "invalid_citation_url",
    );
  });

  it("keeps the percent sign of a malformed escape, as Elixir 1.20 does", () => {
    // Decoded as `sk-abc%ZZdefghij`: the `%` stops the credential pattern.
    expect(outcome(payloadText({ citationUrl: "https://example.com/?n=sk-abc%ZZdefghij" }))).toBe(
      "ok",
    );
  });

  it("checks the decoded parameter text as a whole", () => {
    // No parameter holds the credential; the decoded text `Bearer abc=1` does.
    expect(outcome(payloadText({ citationUrl: "https://example.com/?Bearer+abc=1" }))).toBe(
      "invalid_citation_url",
    );
  });

  it("checks the parameters of the fragment", () => {
    // The raw text escapes the underscore, so only the decoded key is a secret key.
    expect(outcome(payloadText({ citationUrl: "https://example.com/#client%5Fsecret=abc" }))).toBe(
      "invalid_citation_url",
    );
    expect(outcome(payloadText({ citationUrl: "https://example.com/#section%5Fname=abc" }))).toBe(
      "ok",
    );
  });
});

describe("citation URLs", () => {
  const citationOf = (text: string): string | null => {
    const checked = check(text);
    return Result.isSuccess(checked)
      ? checked.success.observations[0].citationUrl
      : checked.failure;
  };

  it("leaves out a default port, as URI.to_string/1 does", () => {
    expect(citationOf(payloadText({ citationUrl: "https://example.com:443/x" }))).toBe(
      "https://example.com/x",
    );
  });

  it("writes an IPv6 host in brackets before a port above 2^53", () => {
    // `recommendation_presence` accepts a citation on any host.
    const text = Str.replace(
      payloadText({ citationUrl: "http://[::1]:99999999999999999999/a" }),
      "brand_discovery",
      "recommendation_presence",
    );
    expect(citationOf(text)).toBe("http://[::1]:99999999999999999999/a");
  });

  it("accepts a missing citation of an observation that is not found", () => {
    const text = Str.replace(
      Str.replace(payloadText(), `"citation_url":"https://example.com/",`, ""),
      `"status":"found"`,
      `"status":"not_found"`,
    );
    expect(citationOf(text)).toBe(null);
  });
});

describe("body", () => {
  it("refuses a body that is not UTF-8", () => {
    const checked = checkPayload(Uint8Array.from([0x7b, 0xff, 0x7d]), "example.com", nowMicros);
    expect(Result.isFailure(checked) ? checked.failure : "ok").toBe("invalid_json");
  });
});

describe("payload fields", () => {
  it("accepts a three-letter locale", () => {
    const checked = check(payloadText({ locale: "FIL" }));
    expect(Result.isSuccess(checked) ? checked.success.locale : checked.failure).toBe("fil");
  });

  it("refuses a request id with more text after the UUID", () => {
    expect(outcome(payloadText({ requestId: "9b2f8a4e-1c3d-4e5f-8a6b-7c8d9e0f1a2bX" }))).toBe(
      "invalid_request_id",
    );
  });

  it("writes a raw 16-byte request id as hex with leading zeros", () => {
    const raw = Arr.join(
      Arr.makeBy(16, (index) => `\\u00${Str.padStart(2, "0")((index + 1).toString(16))}`),
      "",
    );
    const checked = check(payloadText({ requestId: raw }));
    expect(Result.isSuccess(checked) ? checked.success.requestId : checked.failure).toBe(
      "01020304-0506-0708-090a-0b0c0d0e0f10",
    );
  });

  it("accepts a provenance of exactly 4 000 canonical bytes", () => {
    // `{"a":"…","b":"…",…}`: 9 values of 430 bytes and one that fills the rest.
    const full = Arr.map(
      ["a", "b", "c", "d", "e", "f", "g", "h", "i"],
      (key) => `"${key}":"${repeat(430, "x")}"`,
    );
    const withLast = (length: number): string =>
      `{${Arr.join(full, ",")},"j":"${repeat(length, "y")}"}`;
    const provenance = (total: number): string => withLast(total - withLast(0).length);
    expect(canonicalJson(tree(provenance(4_000))).length).toBe(4_000);
    expect(outcome(payloadText({ provenance: provenance(4_000) }))).toBe("ok");
    expect(outcome(payloadText({ provenance: provenance(4_001) }))).toBe("invalid_provenance");
  });

  it("accepts an observation time of exactly 300 seconds in the future", () => {
    expect(outcome(payloadText({ observedAt: "2026-12-02T12:05:00Z" }))).toBe("ok");
    expect(outcome(payloadText({ observedAt: "2026-12-02T12:05:00.000001Z" }))).toBe(
      "observed_at_too_far_in_future",
    );
  });

  it("writes false in the canonical JSON", () => {
    expect(canonicalJson(tree("[false,true,null]"))).toBe("[false,true,null]");
  });
});

describe("preflight", () => {
  it("reads a body of exactly the Plug limit", () => {
    const padded = `{${repeat(maxBodyBytes - 2, " ")}}`;
    expect(outcome(padded)).toBe("invalid_payload");
    expect(outcome(`${padded} `)).toBe("payload_too_large");
  });

  it("counts the bytes of keys", () => {
    expect(outcome(`{"${repeat(65_537, "k")}":1}`)).toBe("payload_too_large");
    expect(outcome(`{"${repeat(65_536, "k")}":1}`)).toBe("unknown_key");
  });

  it("counts the depth of nested lists", () => {
    expect(preflight(tree(`${repeat(8, "[")}1${repeat(8, "]")}`))).toBe(undefined);
    expect(preflight(tree(`${repeat(9, "[")}1${repeat(9, "]")}`))).toBe("payload_too_deep");
  });

  it("accepts exactly 1 024 nodes", () => {
    // One root list, 64 lists, and 959 or 960 texts in them.
    const lists = (texts: number): string =>
      `[${Arr.join(
        Arr.makeBy(
          64,
          (index) =>
            `[${Arr.join(
              Arr.makeBy(index < 63 ? 15 : texts, () => `"v"`),
              ",",
            )}]`,
        ),
        ",",
      )}]`;
    expect(preflight(tree(lists(14)))).toBe(undefined);
    expect(preflight(tree(lists(15)))).toBe("payload_too_large");
  });
});

describe("errors", () => {
  it("lists each reason that the Elixir reference gives", () => {
    const reasons = Arr.map(referenceReasons, (reason) =>
      Schema.decodeUnknownOption(ImportReason)(reason),
    );
    expect(Arr.filter(reasons, Option.isNone)).toEqual([]);
    expect(referenceReasons.length).toBe(27);
  });

  it("names each error in the namespace of the package", () => {
    expect([
      new ImportRefused({ reason: "invalid_json" })._tag,
      new ImportConflict()._tag,
      new DiscoverabilityNotFound()._tag,
    ]).toEqual([
      "@isagentready/discoverability/ImportRefused",
      "@isagentready/discoverability/ImportConflict",
      "@isagentready/discoverability/DiscoverabilityNotFound",
    ]);
  });
});

const referenceReasons: ReadonlyArray<string> = [
  "invalid_json",
  "payload_too_large",
  "payload_too_deep",
  "secret_material_rejected",
  "unknown_key",
  "invalid_payload",
  "invalid_request_id",
  "unsupported_schema_version",
  "invalid_provider",
  "invalid_model",
  "invalid_locale",
  "invalid_provenance",
  "invalid_observations",
  "observations_required",
  "too_many_observations",
  "invalid_observation",
  "invalid_probe_key",
  "unknown_probe_key",
  "invalid_status",
  "invalid_position",
  "invalid_citation_url",
  "answer_summary_too_large",
  "invalid_evidence_source",
  "evidence_too_large",
  "invalid_observed_at",
  "observed_at_too_far_in_future",
  "duplicate_probe_key",
];

const layer = withDatabase(Layer.merge(Discoverability.layer, Scanning.layer));

const outcomeOf = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<string, never, R> =>
  Effect.match(effect, {
    onSuccess: () => "ok",
    onFailure: (error) => (Schema.is(DiscoverabilityNotFound)(error) ? "not_found" : "other"),
  });

describe("importObservations", () => {
  it.effect("stores the observation time in milliseconds, rounded down", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const site = yield* monitoredSite((yield* website("example.com")).id);
      const imported = yield* importObservations(
        site,
        encoder.encode(payloadText({ observedAt: "2026-12-02T11:00:00.000500Z" })),
      );
      const before1970 = yield* importObservations(
        site,
        encoder.encode(
          payloadText({
            requestId: "0f6a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b",
            observedAt: "1969-12-31T23:59:59.999500Z",
          }),
        ),
      );
      expect([
        imported.stored.observations[0]?.observed_at,
        before1970.stored.observations[0]?.observed_at,
      ]).toEqual([Date.UTC(2026, 11, 2, 11), -1]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses a site id that is not a UUID", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      expect(
        yield* outcomeOf(importObservations("not-a-uuid", encoder.encode(payloadText()))),
      ).toBe("not_found");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives not found when the site loses its ownership before the write", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const site = yield* monitoredSite((yield* website("example.com")).id);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE monitored_sites SET status = 'paused' WHERE id = ${site}`;
      // The read still sees the verified site; the write does not.
      const raced = Layer.effect(
        Discoverability,
        Effect.gen(function* () {
          const real = yield* Discoverability;
          return { ...real, verifiedDomain: () => Effect.succeedSome("example.com") };
        }),
      );
      const result = yield* outcomeOf(
        importObservations(site, encoder.encode(payloadText())).pipe(Effect.provide(raced)),
      );
      expect(result).toBe("not_found");
    }).pipe(Effect.provide(layer)),
  );
});
