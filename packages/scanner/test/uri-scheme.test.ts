import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { newUri } from "../src/uri.ts";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";

// Each expectation is the output of `newUri` before the scheme regex became a loop.
// The cases fix where the scheme ends and what a value without a scheme gives.
describe("newUri scheme detection", () => {
  it.each([
    ["https://example.com/a", { scheme: "https", host: "example.com", port: 443, path: "/a" }],
    ["HTTP://Example.com", { scheme: "http", host: "Example.com", port: 80 }],
    ["a:", { scheme: "a" }],
    ["a+b.c-d:x", { scheme: "a+b.c-d", path: "x" }],
    ["mailto:a@b", { scheme: "mailto", path: "a@b" }],
  ])("reads the scheme of %j", (value, uri) => {
    expect(newUri(value)).toEqual({ ok: true, uri });
  });

  it.each([
    ["example.com/path", { path: "example.com/path" }],
    ["abc", { path: "abc" }],
    ["abc/d:e", { path: "abc/d:e" }],
    ["a?b:c", { path: "a", query: "b:c" }],
    ["a#b:c", { path: "a", fragment: "b:c" }],
  ])("reads %j as a reference without a scheme", (value, uri) => {
    expect(newUri(value)).toEqual({ ok: true, uri });
  });

  it("accepts an empty string", () => {
    expect(newUri("")).toEqual({ ok: true, uri: {} });
  });

  it.each([
    [":foo", ":"],
    [":", ":"],
    ["1abc:x", ":"],
    ["-a:b", ":"],
    ["ab cd:x", " "],
  ])("rejects %j at %j", (value, part) => {
    expect(newUri(value)).toEqual({ ok: false, part });
  });

  it(
    "reads a long run of letters without a colon in linear time",
    () => {
      expectLinearTime(
        20_000,
        (size) => Str.repeat(size)("a"),
        (value) => newUri(value),
      );
    },
    heavyTestTimeout,
  );

  it(
    "reads a long run of letters before a late invalid character in linear time",
    () => {
      expectLinearTime(
        20_000,
        (size) => `${Str.repeat(size)("a")} :`,
        (value) => newUri(value),
      );
    },
    heavyTestTimeout,
  );
});
