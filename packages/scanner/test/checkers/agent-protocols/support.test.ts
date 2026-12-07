/** Port of `test/isagentready/scanning/checkers/agent_protocols/support_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import { UnexpectedStatus } from "../../../src/fetch-errors.ts";
import {
  fetchFirstJson,
  isNonEmptyString,
  isValidHttpEndpoint,
  isValidHttpUrl,
  parseJson,
  rateLimitHeaderSubset,
  skipCheckpoint,
} from "../../../src/checkers/agent-protocols/support.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";

describe("Support", () => {
  it("parses JSON without raising on malformed input", () => {
    expect(parseJson('{"name":"agent"}')).toEqual({ value: { name: "agent" } });
    expect(parseJson("not-json")).toBeUndefined();
  });

  it("builds conditional skip checkpoints with the persisted shape", () => {
    expect(skipCheckpoint("4.7", "Declarative Form Quality", 0)).toStrictEqual({
      id: "4.7",
      name: "Declarative Form Quality",
      status: "skip",
      score: 0,
      max_score: 0,
      details: "Skipped - prerequisite check not met.",
      recommendation: null,
      why: null,
      code_example: null,
      references: null,
    });
  });

  it("redacts partition keys and unknown values from persisted RateLimit headers", () => {
    const partitionKey = "c2Vuc2l0aXZlLXVzZXItaWQ=";
    const subset = rateLimitHeaderSubset({
      ratelimit: `"per-user";r=1;t=30;pk=:${partitionKey}:;vendor="private-extension"`,
      authorization: "Bearer private",
    });
    const snapshot = Arr.join([...Rec.keys(subset), ...Rec.values(subset)], " ");
    expect(subset["ratelimit"]).toBe('"per-user";r=1;t=30;pk=::');
    expect(snapshot).not.toContain(partitionKey);
    expect(snapshot).not.toContain("private-extension");
    expect(snapshot).not.toContain("Bearer private");
  });

  it("redacts the parameters of RateLimit-Policy and invalid members", () => {
    expect(
      rateLimitHeaderSubset({ "ratelimit-policy": '"burst";q=100;w=60;qu="requests";x=1, token' }),
    ).toEqual({ "ratelimit-policy": '"burst";q=100;w=60;qu="redacted", "invalid"' });
    expect(rateLimitHeaderSubset({ "ratelimit-policy": '"a";q="text";w=?1' })).toEqual({
      "ratelimit-policy": '"a";q=?0;w=?0',
    });
    expect(rateLimitHeaderSubset({ ratelimit: "" })).toEqual({
      ratelimit: "[malformed redacted]",
    });
    expect(rateLimitHeaderSubset({ ratelimit: '"q\\"x"' })).toEqual({ ratelimit: '"q\\"x"' });
  });

  it("keeps legacy integer headers and redacts other values", () => {
    expect(
      rateLimitHeaderSubset({
        "x-ratelimit-limit": " 100 ",
        "x-ratelimit-remaining": "ten",
        "ratelimit-reset": "1.5",
        "retry-after": "120",
        "x-other": "1",
      }),
    ).toEqual({
      "x-ratelimit-limit": "100",
      "x-ratelimit-remaining": "[invalid redacted]",
      "ratelimit-reset": "[invalid redacted]",
      "retry-after": "120",
    });
    expect(rateLimitHeaderSubset({ "x-ratelimit-limit": repeat("1", 200) })).toEqual({
      "x-ratelimit-limit": repeat("1", 128),
    });
    expect(rateLimitHeaderSubset(null)).toEqual({});
  });

  // Each case is the result of `:httpd_util.convert_request_date/1` on OTP 29.
  it.each([
    ["Sun, 06 Nov 1994 08:49:37 GMT", true],
    ["Sunday, 06-Nov-94 08:49:37 GMT", true],
    ["Sun Nov  6 08:49:37 1994", true],
    ["Xyz, 06 Nov 1994 08:49:37 GMT", true],
    ["Sun, 31 Feb 1994 25:60:37 UTC", true],
    ["Sun, 06 Nov 1994 08:49:37", true],
    ["Wed Nov 16 08:49:37 1994", true],
    ["Sunday, 06-Nov-1994 08:49:37 GMT", true],
    ["Sun, 6 Nov 1994 08:49:37 GMT", false],
    ["Sun, 06 nov 1994 08:49:37 GMT", false],
    ["Sun Nov 6 08:49:37 1994", false],
    ["Sun, 06 Nov 94 08:49:37 GMT", false],
    ["Sun, 06 Nov 1994 8:49:37 GMT", false],
    ["Sun, 06 Nov 1994 08:49.37 GMT", false],
    ["Sunday, 06-Nov-9x 08:49:37 GMT", false],
    ["Sunday, 06-Nov-94 08:49:37", false],
    ["S", false],
  ])("checks the Retry-After date %j", (date, valid) => {
    expect(rateLimitHeaderSubset({ "retry-after": date })).toEqual({
      "retry-after": valid ? date : "[invalid redacted]",
    });
  });

  it("checks string, URL and endpoint shapes", () => {
    expect(isNonEmptyString(" a ")).toBe(true);
    expect(isNonEmptyString(" \n")).toBe(false);
    expect(isNonEmptyString(1)).toBe(false);
    expect(isValidHttpUrl(" https://example.com/a ")).toBe(true);
    expect(isValidHttpUrl("HTTPS://example.com")).toBe(true);
    expect(isValidHttpUrl("ftp://example.com")).toBe(false);
    expect(isValidHttpUrl("https://")).toBe(false);
    expect(isValidHttpUrl("https://example.com/a b")).toBe(false);
    expect(isValidHttpUrl(null)).toBe(false);
    expect(isValidHttpEndpoint("/mcp")).toBe(true);
    expect(isValidHttpEndpoint("https://example.com/mcp")).toBe(true);
    expect(isValidHttpEndpoint("//mcp")).toBe(false);
    expect(isValidHttpEndpoint("/")).toBe(false);
    expect(isValidHttpEndpoint("mcp")).toBe(false);
    expect(isValidHttpEndpoint("/m cp")).toBe(false);
    expect(isValidHttpEndpoint(7)).toBe(false);
  });

  it.effect("returns the first nonempty JSON object that passes the validator", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        json: {
          "https://example.com/a": {},
          "https://example.com/b": { name: "skip" },
          "https://example.com/c": new UnexpectedStatus({ status: 404 }),
          "https://example.com/d": { name: "ok" },
        },
      });
      const found = yield* fetchFirstJson(
        ["/a", "/b", "/c", "/d"],
        "https://example.com",
        (json) => json["name"] === "ok",
      ).pipe(Effect.provide(stub.layer));
      expect(found).toEqual({ json: { name: "ok" }, endpoint: "https://example.com/d" });
      const missing = yield* fetchFirstJson(["/a"], "https://example.com", () => true).pipe(
        Effect.provide(stub.layer),
      );
      expect(missing).toBeUndefined();
    }),
  );
});
