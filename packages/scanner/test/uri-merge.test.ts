import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { mergeUri, newUri, parseUri, uriToString, type Uri } from "../src/uri.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

const strict = (value: string): Uri => {
  const parsed = newUri(value);
  if (!parsed.ok) {
    return expect.unreachable(`invalid URI ${value}`);
  }
  return parsed.uri;
};

const merged = (base: string, rel: string): string | undefined => {
  const uri = mergeUri(strict(base), strict(rel));
  return uri === undefined ? undefined : uriToString(uri);
};

// Each expectation is the output of `URI.merge(URI.new!(base), URI.new!(rel)) |> URI.to_string()`
// on Elixir 1.20.5.
const cases: ReadonlyArray<readonly [string, string, string]> = [
  ["https://example.com", "", "https://example.com"],
  ["https://example.com", "?q=2", "https://example.com?q=2"],
  ["https://example.com", ".", "https://example.com/"],
  ["https://example.com/", "/", "https://example.com/"],
  ["https://example.com/", "#frag", "https://example.com/#frag"],
  ["https://example.com/", "/+join/x", "https://example.com/+join/x"],
  ["https://example.com/a/b", "foo", "https://example.com/a/foo"],
  ["https://example.com/a/b", "//other.example/p", "https://other.example/p"],
  ["https://example.com/a/b", "mailto:x@y", "mailto:x@y"],
  ["https://example.com/a/b/", "./foo", "https://example.com/a/b/foo"],
  ["https://example.com/a/b/", "../foo", "https://example.com/a/foo"],
  ["https://example.com/a/b/", "../../../../foo", "https://example.com/foo"],
  ["https://example.com/a/b/", "/a/../b", "https://example.com/b"],
  ["https://example.com/a/b/", "https://x.example/a/../b", "https://x.example/b"],
  ["https://example.com/a/b/", "a/b/..", "https://example.com/a/b/a/"],
  ["https://example.com/a/b/", "..", "https://example.com/a/"],
  ["https://example.com/a/b/", "//u@h:99/p", "https://u@h:99/p"],
  ["http://example.com:80/x?q=1#f", "../foo", "http://example.com/foo"],
  ["http://example.com:80/x?q=1#f", "a/b/..", "http://example.com/a/"],
  [
    "http://example.com:80/x?q=1#f",
    "/.well-known/llms.txt#x",
    "http://example.com/.well-known/llms.txt#x",
  ],
  ["https://[::1]:8443/p", "../../../../foo", "https://[::1]:8443/foo"],
  ["https://[::1]:8443/p", "a/b/.", "https://[::1]:8443/a/b/"],
  ["https://[::1]:8443/p", "docs/./a?x#y", "https://[::1]:8443/docs/a?x#y"],
  ["https://example.com/a/./b/../c", "/a/../b", "https://example.com/b"],
  ["https://example.com/a/./b/../c", "..", "https://example.com/"],
];

describe("mergeUri and uriToString", () => {
  it.each(cases)("merges %s with %s as Elixir does", (base, rel, expected) => {
    expect(merged(base, rel)).toBe(expected);
  });

  it("returns undefined where Elixir raises for a base without a scheme", () => {
    expect(mergeUri(strict("/relative"), strict("x"))).toBeUndefined();
  });

  it("returns undefined where URI.to_string raises for a host with a relative path", () => {
    expect(uriToString({ ...strict("https://example.com"), path: "relative" })).toBeUndefined();
  });

  it("merges lenient URI.parse results", () => {
    const uri = mergeUri(parseUri("https://Example.com/docs/"), parseUri("api"));
    expect(uri === undefined ? undefined : uriToString(uri)).toBe("https://Example.com/docs/api");
  });

  it("merges paths with repeated slashes and dot segments", () => {
    expect(merged("https://example.com", "/////../mcp")).toBe("https:////mcp");
    expect(merged("https://example.com/a/b/", "../../../c/./d/..")).toBe("https://example.com/c/");
    const slashes = `${Arr.join(
      Arr.makeBy(500, () => ""),
      "/",
    )}mcp`;
    expect(Str.endsWith(merged("https://example.com", slashes) ?? "", "/mcp")).toBe(true);
  });

  it("merges a path of many segments in linear time", scalingTestOptions, () => {
    const slashes = (size: number): string =>
      `${Arr.join(
        Arr.makeBy(size, () => ""),
        "/",
      )}mcp`;
    expectLinearTime(5_000, slashes, (path) => merged("https://example.com", path));
  });
});
