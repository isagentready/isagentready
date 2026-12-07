/**
 * The HTTP/1.1 request encoder of the Node client. A port of the request side
 * of `Mint.HTTP1.request/5` and `Mint.HTTP1.Request.encode/4` (Mint 1.11.0).
 *
 * Mint adds `user-agent: mint/1.11.0` and `host` in front of the headers
 * when they are absent, sends every header name in lower case, and refuses a
 * request target, a method, a header name or a header value with a byte
 * outside the allowed set. The node:http client adds `Connection` and other
 * headers, so the client writes the bytes itself.
 */
import * as Arr from "effect/Array";
import type { RequestSpec } from "../HttpClient.ts";
import { lowerAscii } from "../Bytes.ts";
import { isTchar } from "./Http1Decoder.ts";

/** The `@user_agent` of Mint 1.11.0. */
const mintUserAgent = "mint/1.11.0";

const encoder = new TextEncoder();

/**
 * `validate_target/1`: `%` with two hexadecimal digits, or a byte that
 * `URI.char_unescaped?/1` allows (the reserved and unreserved characters of
 * RFC 3986).
 */
const targetPattern = /^(?:%[0-9A-Fa-f]{2}|[:/?#[\]@!$&'()*+,;=A-Za-z0-9~_.-])+$/;

const validTarget = (target: string): boolean => targetPattern.test(target);

const validValue = (value: Uint8Array): boolean =>
  value.every((byte) => (byte >= 33 && byte <= 126) || byte === 32 || byte === 9);

/**
 * The bytes of the request, or the reason atom of the `Mint.HTTPError` that
 * Mint returns before it sends anything.
 */
export const encodeRequest = (spec: RequestSpec): Uint8Array | string => {
  const canonical = Arr.map(spec.headers, ([name, value]) => [lowerAscii(name), value] as const);
  const has = (name: string): boolean => Arr.some(canonical, ([header]) => header === name);
  const withDefaults = [
    ...(has("host") ? [] : [["host", spec.hostname] as const]),
    ...(has("user-agent") ? [] : [["user-agent", mintUserAgent] as const]),
    ...canonical,
  ];
  const headers =
    spec.body !== null && !Arr.some(withDefaults, ([name]) => name === "content-length")
      ? [["content-length", String(spec.body.length)] as const, ...withDefaults]
      : withDefaults;

  if (!validTarget(spec.path)) return "invalid_request_target";
  const method = encoder.encode(spec.method);
  if (!method.every(isTchar)) return "invalid_request_method";

  const lines = [`${spec.method} ${spec.path} HTTP/1.1\r\n`];
  for (const [name, value] of headers) {
    if (!encoder.encode(name).every(isTchar)) return "invalid_header_name";
    if (!validValue(encoder.encode(value))) return "invalid_header_value";
    lines.push(`${name}: ${value}\r\n`);
  }
  lines.push("\r\n");
  const head = encoder.encode(Arr.join(lines, ""));
  if (spec.body === null) return head;
  const bytes = new Uint8Array(head.length + spec.body.length);
  bytes.set(head, 0);
  bytes.set(spec.body, head.length);
  return bytes;
};
