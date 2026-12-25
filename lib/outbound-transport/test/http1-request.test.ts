/**
 * The HTTP/1.1 request encoder: valid encoding and each refusal reason.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import type { RequestSpec } from "../src/HttpClient.ts";
import { encodeRequest } from "../src/node/Http1Request.ts";

const baseSpec: RequestSpec = {
  scheme: "https",
  address: "93.184.216.34",
  family: "inet",
  port: 443,
  hostname: "example.com",
  connectTimeoutMillis: 5_000,
  method: "GET",
  path: "/path",
  headers: [],
  body: null,
  exchange: { request: 0, attempt: 0 },
};

const specWithMethod = (method: string): RequestSpec => {
  const spec: RequestSpec = { ...baseSpec };
  Reflect.set(spec, "method", method);
  return spec;
};

describe("the HTTP/1 request encoder", () => {
  it("encodes a valid request with a host header", () => {
    const encoded = encodeRequest(baseSpec);
    expect(encoded).toBeInstanceOf(Uint8Array);
    if (encoded instanceof Uint8Array) {
      const text = new TextDecoder().decode(encoded);
      expect(Str.startsWith("GET /path HTTP/1.1\r\n")(text)).toBe(true);
      expect(text).toContain("host: example.com\r\n");
    }
  });

  it.each([
    ["a space", "/bad path"],
    ["CRLF", "/bad\r\npath"],
    ["a byte above 126", "/bad\x7fpath"],
  ])("refuses a path with %s", (_label, path) => {
    expect(encodeRequest({ ...baseSpec, path })).toBe("invalid_request_target");
  });

  it("refuses a method with a space", () => {
    expect(encodeRequest(specWithMethod("GET EXTRA"))).toBe("invalid_request_method");
  });

  it.each([
    ["a colon", "x-bad:name"],
    ["a space", "x-bad name"],
  ])("refuses a header name with %s", (_label, name) => {
    expect(encodeRequest({ ...baseSpec, headers: [[name, "ok"]] })).toBe("invalid_header_name");
  });

  it.each([
    ["CR", "bad\rvalue"],
    ["LF", "bad\nvalue"],
    ["NUL", "bad\0value"],
  ])("refuses a header value with %s", (_label, value) => {
    expect(encodeRequest({ ...baseSpec, headers: [["x-test", value]] })).toBe(
      "invalid_header_value",
    );
  });

  it("refuses a hostname with CRLF", () => {
    expect(encodeRequest({ ...baseSpec, hostname: "example.com\r\nx-injected: 1" })).toBe(
      "invalid_header_value",
    );
  });
});
