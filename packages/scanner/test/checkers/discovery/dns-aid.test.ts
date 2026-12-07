import { describe, expect, it } from "@effect/vitest";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import * as Rec from "effect/Record";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { checkDnsAid } from "../../../src/checkers/discovery/dns-aid.ts";
import { type FetchError, UnexpectedStatus } from "../../../src/fetch-errors.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";

const resolver = (name: string, type: string): string =>
  `https://dns.google/resolve?name=${name}&type=${type}`;

const names = [
  ["_index._agents.example.com", "SVCB"],
  ["_mcp._agents.example.com", "SVCB"],
  ["_a2a._agents.example.com", "SVCB"],
  ["_index._agents.example.com", "TXT"],
] as const;

/** Every lookup answers NXDOMAIN, except the given ones. */
const json = (
  answers: Readonly<Record<string, Schema.Json | FetchError>> = {},
  fallback: Schema.Json | FetchError = { Status: 3 },
): Readonly<Record<string, Schema.Json | FetchError>> => ({
  ...Rec.fromEntries(Arr.map(names, ([name, type]) => [resolver(name, type), fallback] as const)),
  ...answers,
});

const run = (
  domain: string,
  answers: Readonly<Record<string, Schema.Json | FetchError>>,
): Effect.Effect<Checkpoint> =>
  checkDnsAid(domain).pipe(Effect.provide(makeStubFetcher({ json: answers }).layer));

const svcb = {
  Status: 0,
  Answer: [
    { name: "_mcp._agents.example.com.", type: 64, data: "1 example.com. alpn=mcp,h2 port=443" },
  ],
};
const txt = {
  Status: 0,
  Answer: [{ name: "_index._agents.example.com.", type: 16, data: '"agents=..."' }],
};

describe("DNS-AID (1.14)", () => {
  it.effect("skips instead of failing when the resolver is unavailable", () =>
    Effect.gen(function* () {
      const item = yield* run("example.com", json({}, new UnexpectedStatus({ status: 429 })));
      expect(item).toMatchObject({ status: "skip", max_score: 0 });
      expect(item.details_bindings?.["reason"]).toBe("resolver_error:{:unexpected_status, 429}");
    }),
  );

  it.effect("passes when an _agents SVCB record exists (www prefix stripped)", () =>
    Effect.gen(function* () {
      const item = yield* run(
        "www.example.com",
        json({ [resolver("_mcp._agents.example.com", "SVCB")]: svcb }),
      );
      expect(item).toMatchObject({
        id: "1.14",
        status: "pass",
        score: 10,
        max_score: 10,
        reason_code: null,
      });
      expect(item.details_bindings?.["names"]).toBe("_mcp._agents.example.com");
      expect(item.evidence).toEqual({
        records: [
          {
            name: "_mcp._agents.example.com",
            type: "SVCB",
            data: "1 example.com. alpn=mcp,h2 port=443",
          },
        ],
      });
    }),
  );

  it.effect("is partial with only a TXT fallback record", () =>
    Effect.gen(function* () {
      const item = yield* run(
        "example.com",
        json({ [resolver("_index._agents.example.com", "TXT")]: txt }),
      );
      expect(item).toMatchObject({ status: "partial", score: 5, reason_code: "dns_aid_txt_only" });
      expect(item.recommendation).toContain("SVCB");
      expect(item.recommendation).toContain("Keep the TXT fallback");
      expect(item.recommendation).not.toContain("well-known");
      expect(item.details).toBe(
        "Found only a TXT fallback record for %{names}; the draft prefers SVCB records.",
      );
      expect(item.code_example).toContain("_index._agents.example.com.");
    }),
  );

  it.effect("accepts direct SVCB without parameters alongside TXT", () =>
    Effect.gen(function* () {
      const item = yield* run(
        "example.com",
        json({
          [resolver("_index._agents.example.com", "SVCB")]: {
            Status: 0,
            Answer: [{ name: "_index._agents.example.com.", type: 64, data: "1 example.com." }],
          },
          [resolver("_index._agents.example.com", "TXT")]: txt,
        }),
      );
      expect(item).toMatchObject({ status: "pass", score: 10 });
      expect(item.observed).toEqual({ zone: "example.com", names: ["_index._agents.example.com"] });
      const records = item.evidence?.["records"];
      expect(records).toHaveLength(2);
      expect(records).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "SVCB" }),
          expect.objectContaining({ type: "TXT" }),
        ]),
      );
    }),
  );

  it.effect("fails with a zone-specific recommendation when nothing resolves", () =>
    Effect.gen(function* () {
      const item = yield* run("example.com", json());
      expect(item).toMatchObject({
        status: "fail",
        score: 0,
        max_score: 10,
        reason_code: "dns_aid_records_missing",
      });
      expect(item.recommendation_bindings?.["zone"]).toBe("example.com");
      expect(item.code_example).toContain("_index._agents.example.com.");
    }),
  );

  it.effect("skips when the fetcher cannot resolve JSON", () =>
    Effect.gen(function* () {
      const item = yield* checkDnsAid("example.com").pipe(
        Effect.provide(makeStubFetcher({ unsupported: ["fetchJson"] }).layer),
      );
      expect(item).toMatchObject({ status: "skip", max_score: 0 });
      expect(item.details_bindings?.["reason"]).toBe("resolver_unavailable");
    }),
  );

  it.effect("counts an HTTPS answer as SVCB and ignores other record types", () =>
    Effect.gen(function* () {
      const item = yield* run(
        "example.com",
        json({
          [resolver("_a2a._agents.example.com", "SVCB")]: {
            Status: 0,
            Answer: [
              { name: "x", type: 5, data: "cname." },
              { name: "x", type: 65, data: 7 },
            ],
          },
        }),
      );
      expect(item.status).toBe("pass");
      expect(item.evidence).toEqual({
        records: [{ name: "_a2a._agents.example.com", type: "SVCB", data: "7" }],
      });
    }),
  );

  it.effect("treats a document without Status and Answer as an unexpected document", () =>
    Effect.gen(function* () {
      const item = yield* run("example.com", json({}, { Comment: "no status" }));
      expect(item.details_bindings?.["reason"]).toBe("resolver_error::unexpected_document");
    }),
  );
});
