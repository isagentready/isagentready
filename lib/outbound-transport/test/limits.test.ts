/**
 * Hostile input sizes. A site controls the response bytes and the `Location`
 * value, so the decoder and the URI parser must not need stack depth or
 * quadratic time for long input.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { ProtocolReason } from "../src/HttpClient.ts";
import { makeHttp1Decoder } from "../src/node/Http1Decoder.ts";
import { formatUri, mergeUri, parseUri } from "../src/Uri.ts";
import { expectLinearTimeAt, scalingTestOptions } from "@isagentready/test-support/scaling";

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("the HTTP/1 decoder", () => {
  it("decodes 50 000 one-byte chunks in one read", () => {
    const decoder = makeHttp1Decoder("GET");
    const chunks = Str.repeat("1\r\nx\r\n", 50_000);
    const result = decoder.handleData(
      encode(`HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n${chunks}0\r\n\r\n`),
    );
    expect(result.error).toBeUndefined();
    expect(Arr.filter(result.events, (event) => event.type === "data").length).toBe(50_000);
    expect(result.events.at(-1)).toEqual({ type: "done" });
  });

  it("decodes 20 000 interim responses in one read", () => {
    const decoder = makeHttp1Decoder("GET");
    const interim = Str.repeat("HTTP/1.1 100 Continue\r\n\r\n", 20_000);
    const result = decoder.handleData(
      encode(`${interim}HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok`),
    );
    expect(result.error).toBeUndefined();
    expect(result.events.at(-1)).toEqual({ type: "done" });
  });

  it("refuses a header block above 256 KiB", () => {
    const decoder = makeHttp1Decoder("GET");
    const headers = Str.repeat(`x-pad: ${Str.repeat("a", 1_000)}\r\n`, 270);
    const result = decoder.handleData(encode(`HTTP/1.1 200 OK\r\n${headers}\r\n`));
    expect(result.error).toEqual(new ProtocolReason({ name: "max_header_list_size_exceeded" }));
  });

  it("refuses a chunk size line above 256 KiB", () => {
    const decoder = makeHttp1Decoder("GET");
    const extension = `;ext=${Str.repeat("a", 256 * 1024 + 1)}`;
    const result = decoder.handleData(
      encode(
        `HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n1${extension}\r\nx\r\n0\r\n\r\n`,
      ),
    );
    expect(result.error).toEqual(new ProtocolReason({ name: "response_line_too_long" }));
  });
});

describe("the URI parser", () => {
  it("parses a URL with a path of 500 000 characters", () => {
    const uri = parseUri(
      `https://example.com/${Str.repeat("a/", 250_000)}?${Str.repeat("q", 100_000)}`,
    );
    expect(uri?.host).toBe("example.com");
    expect(uri?.query?.length).toBe(100_000);
  });

  it("merges a reference with many dot segments", () => {
    const base = parseUri("https://example.com/a/b");
    const target = parseUri(Str.repeat("x/../", 1_000) + Str.repeat("./", 1_000) + "end");
    const merged = base === undefined || target === undefined ? undefined : mergeUri(base, target);
    expect(merged === undefined ? undefined : formatUri(merged)).toBe("https://example.com/a/end");
  });

  it("merges a reference with 200 000 dot segments in linear time", scalingTestOptions, () => {
    const base = parseUri("https://example.com/a/b");
    expectLinearTimeAt((scale) => {
      const reference = parseUri(
        Str.repeat("x/../", 6_250 * scale) + Str.repeat("./", 6_250 * scale),
      );
      return base === undefined || reference === undefined ? undefined : mergeUri(base, reference);
    });
  });
});
