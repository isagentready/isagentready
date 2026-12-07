/**
 * Ports of `link_header_test.exs`, `protocol_parser_boundaries_test.exs` and
 * the `StructuredFieldDictionary` cases of `discovery_standard_correctness_test.exs`.
 */
import * as Rec from "effect/Record";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { splitHeaderSegments } from "../src/header-segments.ts";
import { invalidValue, linksFromHeaders, parseLinkHeader } from "../src/link-header.ts";
import { type BareItem, parseBareItem, parseDictionary } from "../src/structured-fields.ts";
import { repeat } from "./support/text.ts";

describe("LinkHeader.parse/2", () => {
  it("returns the target, relation types, anchor and parameters of each link-value", () => {
    const links = parseLinkHeader(
      `</docs>; rel="service-doc"; type="text/html", <https://example.com/openapi.json>; rel=service-desc`,
    );
    expect(Arr.map(links, (link) => ({ ...link, params: Rec.fromEntries(link.params) }))).toEqual([
      {
        target: "/docs",
        rels: ["service-doc"],
        anchor: undefined,
        params: { rel: "service-doc", type: "text/html" },
      },
      {
        target: "https://example.com/openapi.json",
        rels: ["service-desc"],
        anchor: undefined,
        params: { rel: "service-desc" },
      },
    ]);
  });

  it("splits a quoted rel into lowercase relation types", () => {
    expect(parseLinkHeader(`</a>; rel="Service-Desc  API-Catalog"`)[0]?.rels).toEqual([
      "service-desc",
      "api-catalog",
    ]);
  });

  it("keeps commas and semicolons inside the target and inside quoted values", () => {
    const [link] = parseLinkHeader(`<https://example.com/a,b;c>; rel="next"; title="x, y; z"`);
    expect(link?.target).toBe("https://example.com/a,b;c");
    expect(link?.params.get("title")).toBe("x, y; z");
  });

  it("uses the first value of a duplicate parameter", () => {
    expect(parseLinkHeader(`</a>; rel="service-doc"; REL="service-desc"`)[0]?.rels).toEqual([
      "service-doc",
    ]);
  });

  it("decodes quoted-pair escapes in quoted values", () => {
    expect(parseLinkHeader(`</a>; rel=next; title="say \\"hi\\""`)[0]?.params.get("title")).toBe(
      `say "hi"`,
    );
  });

  it("returns the anchor, and marks an anchor without a value as invalid", () => {
    expect(parseLinkHeader(`</a>; rel=next; anchor="/other"`)[0]?.anchor).toBe("/other");
    expect(parseLinkHeader(`</a>; rel=next; anchor`)[0]?.anchor).toBe(invalidValue);
  });

  it("rejects an unquoted value that is not a token", () => {
    const [link] = parseLinkHeader(`</a>; rel=service-doc api-catalog`);
    expect(link?.rels).toEqual([]);
    expect(link?.params.get("rel")).toBe(invalidValue);
  });

  it("returns no relation types when rel is absent", () => {
    const [link] = parseLinkHeader(`</a>; type="text/html"`);
    expect(link?.rels).toEqual([]);
    expect(link?.params.get("type")).toBe("text/html");
  });

  it("skips a link-value without an angle-bracket target", () => {
    expect(Arr.map(parseLinkHeader(`/a; rel=next, </b>; rel=next`), (link) => link.target)).toEqual(
      ["/b"],
    );
  });

  it("returns no links for an oversized header value", () => {
    expect(parseLinkHeader(`</a>; rel=next; title="${repeat("x", 40_000)}"`)).toEqual([]);
  });

  it("caps the number of link-values", () => {
    const value = Arr.join(
      Arr.map(Arr.range(1, 10), (index) => `</${index}>; rel=next`),
      ", ",
    );
    expect(parseLinkHeader(value, { maxEntries: 3 })).toHaveLength(3);
  });

  it("returns no links for an unterminated quoted value", () => {
    expect(parseLinkHeader(`</a>; rel="next`)).toEqual([]);
  });
});

describe("LinkHeader.from_headers/2", () => {
  it("reads every Link header case-insensitively and ignores other headers", () => {
    const links = linksFromHeaders([
      ["Link", "</a>; rel=next"],
      ["content-type", "text/html"],
      ["link", "</b>; rel=prev"],
      ["link", null],
    ]);
    expect(Arr.map(links, (link) => link.target)).toEqual(["/a", "/b"]);
  });

  it("keeps Link parameters that name members of the object prototype", () => {
    const [link] = parseLinkHeader(`</a>; constructor="x"; __proto__=y; rel=next`);
    expect(link === undefined ? [] : [...link.params.keys()]).toEqual([
      "constructor",
      "__proto__",
      "rel",
    ]);
    expect(link?.params.get("toString")).toBeUndefined();
  });

  it("accepts a header map", () => {
    expect(linksFromHeaders({ link: "</a>; rel=next" })[0]?.target).toBe("/a");
  });
});

describe("StructuredFieldParser.parse_bare_item/1", () => {
  it("parses every supported RFC 9651 bare-item kind and preserves the suffix", () => {
    const cases: ReadonlyArray<readonly [string, BareItem, string]> = [
      ["agent-token,tail", { kind: "token", value: "agent-token" }, ",tail"],
      [`"quoted\\"string";p`, { kind: "string", value: `quoted"string` }, ";p"],
      ["?0 rest", { kind: "boolean", value: false }, " rest"],
      ["?1", { kind: "boolean", value: true }, ""],
      ["-123,next", { kind: "number", value: "-123" }, ",next"],
      ["12.345;param", { kind: "number", value: "12.345" }, ";param"],
      ["@1700000000,tail", { kind: "date", value: "1700000000" }, ",tail"],
      [":YWJj:,tail", { kind: "binary", value: Uint8Array.from([97, 98, 99]) }, ",tail"],
      [`%"caf%c3%a9";p`, { kind: "display_string", value: "café" }, ";p"],
    ];
    for (const [source, item, rest] of cases) {
      expect(parseBareItem(source)).toEqual({ item, rest });
    }
  });

  it("rejects invalid string, UTF-8 and Base64 encodings", () => {
    for (const source of [`"unterminated`, `%"%ff"`, ":a:", ":YWJj===:"]) {
      expect(parseBareItem(source)).toBeUndefined();
    }
  });

  it("ignores non-zero unused bits in the last Base64 character, as Elixir does", () => {
    expect(parseBareItem(":QR:")).toEqual({
      item: { kind: "binary", value: Uint8Array.from([65]) },
      rest: "",
    });
  });
});

describe("HeaderSegments.split/2", () => {
  it("splits only delimiters outside quoted strings and angle URIs", () => {
    expect(
      splitHeaderSegments(`<https://example.com/a,b>; rel="next", <b>; rel="last"`, ","),
    ).toEqual([`<https://example.com/a,b>; rel="next"`, `<b>; rel="last"`]);
    expect(splitHeaderSegments(`rel="a;b"; title="quoted\\";value"; next=yes`, ";")).toEqual([
      `rel="a;b"`,
      `title="quoted\\";value"`,
      "next=yes",
    ]);
  });

  it("filters empty segments and preserves a stray closing angle", () => {
    expect(splitHeaderSegments(" , first, , second , ", ",")).toEqual(["first", "second"]);
    expect(splitHeaderSegments("one>two,three", ",")).toEqual(["one>two", "three"]);
  });

  it("rejects unterminated quoted, escaped and angle-delimited input", () => {
    expect(splitHeaderSegments(`first,"unterminated`, ",")).toEqual([]);
    expect(splitHeaderSegments(`first,"escaped\\`, ",")).toEqual([]);
    expect(splitHeaderSegments("<https://example.com/a,b", ",")).toEqual([]);
  });
});

describe("StructuredFieldDictionary.parse/1", () => {
  it("keeps the last value of a repeated key", () => {
    expect(parseDictionary("train-ai=y, train-ai=n")?.get("train-ai")).toEqual({
      kind: "token",
      value: "n",
    });
  });

  it("keeps a key that names a member of the object prototype", () => {
    // RFC 8941 keys start with a lowercase letter or "*", so `__proto__` is not a valid key.
    expect(parseDictionary("constructor=?1")?.get("constructor")).toEqual({
      kind: "boolean",
      value: true,
    });
    expect(parseDictionary("a=1")?.get("constructor")).toBeUndefined();
  });

  it("accepts valid dictionaries with parameters and inner lists", () => {
    for (const field of [
      "train-ai=n;example=1",
      `train-ai=n;example="a,b"`,
      "train-ai=n, future-category=n",
      `future-category=(n "example");example=?1, search=y`,
      "train-ai=z, search=n",
      `x=(n "ok";p=?1);q=1, train-ai=n`,
      "x=:YWJj:, train-ai=n",
      `x=%"caf%c3%a9", train-ai=n`,
      "x=999999999999999, train-ai=n",
      "x=999999999999.999, train-ai=n",
      "train-ai=n; foo=1",
      "   train-ai=n",
      "train-ai=n\t,\tsearch=y\t",
    ]) {
      expect(parseDictionary(field), field).toBeDefined();
    }
  });

  it("rejects the whole dictionary when any member is invalid", () => {
    for (const field of [
      "train-ai=n, x=(, )",
      "train-ai=n ;foo=1",
      "train-ai=n, x=1234567890123456",
      "train-ai=n, x=1234567890123.1",
      "train-ai=n, x=:a:",
      `train-ai=n, x=%"%FF"`,
      `train-ai=n, x=%"caf%C3%A9"`,
      "\ttrain-ai=n",
    ]) {
      expect(parseDictionary(field), field).toBeUndefined();
    }
  });

  it("rejects a non-ASCII or oversized value", () => {
    expect(parseDictionary("train-ai=é")).toBeUndefined();
    expect(parseDictionary(`a=${repeat("b", 32_767)}`)).toBeUndefined();
  });
});
