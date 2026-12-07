/**
 * The HTTP/1.1 response decoder of the Node client. A port of the response
 * side of `Mint.HTTP1` 1.11.0 (`http1.ex`, `http1/response.ex`,
 * `http1/parse.ex`).
 *
 * The Elixir transport reads responses through Mint, and the Node parser
 * (llhttp) accepts and refuses other input. A site that sends a header with
 * a space before the colon, data after the response, or a folded header gets
 * a different scan result with llhttp. This port gives the same events and
 * the same errors as Mint for the same bytes. One decoder handles one
 * request: the transport opens one connection for each attempt.
 */
import { charCode, latin1, lowerAscii } from "../Bytes.ts";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import type { ClientReason, ResponseEvent, ResponseHeader } from "../HttpClient.ts";
import { PosixReason, ProtocolReason } from "../HttpClient.ts";

/** Mint `@default_max_header_list_size`. */
const maxHeaderListSize = 256 * 1024;

/** The result of one read: the events, and the reason when the read fails. */
export interface DecodeResult {
  readonly events: ReadonlyArray<ResponseEvent>;
  readonly error: ClientReason | undefined;
}

type ChunkState = null | "trailer" | "crlf" | number;

type Body =
  | { readonly kind: "none" }
  | { readonly kind: "single" }
  | { readonly kind: "untilClosed" }
  | { readonly kind: "informational" }
  | { readonly kind: "contentLength"; readonly remaining: number }
  | { readonly kind: "chunked"; readonly state: ChunkState };

interface RequestState {
  state: "status" | "headers" | "body";
  minorVersion: number | null;
  status: number | null;
  headersBuffer: Array<ResponseHeader>;
  headersSize: number;
  contentLength: number | null;
  connection: Array<string>;
  transferEncoding: Array<string>;
  body: Body | null;
}

/** `undefined` is success. A string is the reason atom of a `Mint.HTTPError`. */
type Step = string | ClientReason | undefined;

/**
 * A step, or the next call. The decoder functions return the next call
 * instead of making it, and `settle` runs the calls in a loop. A read with
 * thousands of small chunks or interim responses therefore needs no stack
 * depth.
 */
interface Next {
  readonly next: () => Bounce;
}
type Bounce = Step | Next;

const bounce = (next: () => Bounce): Next => ({ next });

const isNext = (value: Bounce): value is Next => Predicate.hasProperty(value, "next");

const settle = (start: Bounce): Step => {
  let current = start;
  while (isNext(current)) current = current.next();
  return current;
};

const empty = new Uint8Array(0);
const CR = 13;
const LF = 10;
const SPACE = 32;
const TAB = 9;

const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  if (left.length === 0) return right;
  const joined = new Uint8Array(left.length + right.length);
  joined.set(left, 0);
  joined.set(right, left.length);
  return joined;
};

const isDigit = (byte: number): boolean => byte >= 48 && byte <= 57;
const isHexDigit = (byte: number): boolean =>
  isDigit(byte) || (byte >= 97 && byte <= 102) || (byte >= 65 && byte <= 70);
const isAlpha = (byte: number): boolean =>
  (byte >= 97 && byte <= 122) || (byte >= 65 && byte <= 90);
const tcharSymbols = new Set(Array.from("!#$%&'*+-.^_`|~", (char) => charCode(char)));
/** `is_tchar/1` of `Mint.HTTP1.Parse`. */
export const isTchar = (byte: number): boolean =>
  isDigit(byte) || isAlpha(byte) || tcharSymbols.has(byte);
const isWhitespace = (byte: number): boolean => byte === SPACE || byte === TAB;

const lowerAsciiBytes = (bytes: Uint8Array): string => lowerAscii(latin1(bytes));

const hexValue = (byte: number): number =>
  isDigit(byte) ? byte - 48 : byte >= 97 ? byte - 87 : byte - 55;

// ── Status line (Mint.HTTP1.Response.decode_status_line/1) ───────────────

type StatusLine =
  | {
      readonly kind: "ok";
      readonly minor: number;
      readonly status: number;
      readonly rest: Uint8Array;
    }
  | { readonly kind: "more" }
  | { readonly kind: "error" };

/** The first 12 bytes of a status line that Mint accepts. */
const statusPattern = /^HTTP\/1\.([0-9]) ([1-9][0-9]{2})/;

/** The end of a line at `index`: CRLF or LF, more data, or an error. */
const lineEnd = (data: Uint8Array, index: number): number | "more" | "error" => {
  if (data[index] === CR && data[index + 1] === LF) return index + 2;
  if (data[index] === LF) return index + 1;
  if (index >= data.length || (data[index] === CR && index + 1 === data.length)) return "more";
  return "error";
};

const isReasonByte = (byte: number): boolean =>
  byte === TAB || (byte >= 32 && byte <= 126) || byte >= 128;

/** The index after the reason phrase that starts at `start`. */
const reasonEnd = (data: Uint8Array, start: number): number => {
  let index = start;
  while (index < data.length && isReasonByte(data[index] ?? 0)) index += 1;
  return index;
};

const decodeStatusLine = (data: Uint8Array): StatusLine => {
  const match = statusPattern.exec(latin1(data.subarray(0, 12)));
  if (match === null) {
    return data.length < 12 && !data.includes(LF) ? { kind: "more" } : { kind: "error" };
  }
  const end = lineEnd(data, data[12] === SPACE ? reasonEnd(data, 13) : 12);
  if (typeof end === "string") return { kind: end };
  return {
    kind: "ok",
    minor: Number(match[1]),
    status: Number(match[2]),
    rest: data.subarray(end),
  };
};

// ── Header lines (Mint.HTTP1.Response.decode_header/2) ───────────────────

type HeaderLine =
  | { readonly kind: "header"; readonly header: ResponseHeader; readonly rest: Uint8Array }
  | { readonly kind: "eof"; readonly rest: Uint8Array }
  | { readonly kind: "more" }
  | { readonly kind: "error" };

const trimWhitespace = (bytes: Uint8Array): Uint8Array => {
  let start = 0;
  let end = bytes.length;
  while (start < end && isWhitespace(bytes[start] ?? 0)) start += 1;
  while (end > start && isWhitespace(bytes[end - 1] ?? 0)) end -= 1;
  return bytes.subarray(start, end);
};

const joinSegments = (segments: ReadonlyArray<Uint8Array>): Uint8Array => {
  if (segments.length === 1) return trimWhitespace(segments[0] ?? empty);
  const parts = Arr.map(segments, trimWhitespace);
  const total = Arr.reduce(parts, 0, (sum, part) => sum + part.length) + parts.length - 1;
  const joined = new Uint8Array(total);
  let offset = 0;
  Arr.forEach(parts, (part, index) => {
    if (index > 0) {
      joined[offset] = SPACE;
      offset += 1;
    }
    joined.set(part, offset);
    offset += part.length;
  });
  return trimWhitespace(joined);
};

/** `find_line_end/2`: the index of the first CR or LF, or a failure. */
const findLineEnd = (data: Uint8Array): number | "more" | "error" => {
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index] ?? 0;
    if (byte === CR || byte === LF) return index;
    if (byte !== TAB && (byte < 0x20 || byte === 0x7f)) return "error";
  }
  return "more";
};

/** `skip_line_end/1`: the rest after CRLF or LF. A lone CR at the end needs more data. */
const skipLineEnd = (after: Uint8Array): Uint8Array | "more" | "error" => {
  if (after[0] === CR && after[1] === LF) return after.subarray(2);
  if (after[0] === LF) return after.subarray(1);
  return after.length === 1 ? "more" : "error";
};

/** `decode_header_value/4`: a value with its folded continuation lines. */
const decodeHeaderValue = (data: Uint8Array, name: string): HeaderLine => {
  const segments: Array<Uint8Array> = [];
  let rest = data;
  for (;;) {
    const end = findLineEnd(rest);
    if (typeof end === "string") return { kind: end };
    segments.push(rest.subarray(0, end));
    const next = skipLineEnd(rest.subarray(end));
    if (typeof next === "string") return { kind: next };
    rest = next;
    // A line that starts with a space or a tab folds into this value.
    if (rest[0] !== SPACE && rest[0] !== TAB) {
      return rest.length === 0
        ? { kind: "more" }
        : { kind: "header", header: [name, joinSegments(segments)], rest };
    }
  }
};

/** `find_colon/2`: the index of the colon after a token name. */
const findColon = (data: Uint8Array): number | "more" | "error" => {
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index] ?? 0;
    if (byte === 58) return index === 0 ? "error" : index;
    if (!isTchar(byte)) return "error";
  }
  return "more";
};

const decodeHeader = (data: Uint8Array): HeaderLine => {
  if (data.length === 0 || (data.length === 1 && data[0] === CR)) return { kind: "more" };
  const end = skipLineEnd(data);
  if (end instanceof Uint8Array) return { kind: "eof", rest: end };
  const colon = findColon(data);
  if (typeof colon === "string") return { kind: colon };
  return decodeHeaderValue(data.subarray(colon + 1), lowerAsciiBytes(data.subarray(0, colon)));
};

// ── Header values (Mint.HTTP1.Parse) ─────────────────────────────────────

const tcharClass = "[!#$%&'*+\\-.^_`|~0-9A-Za-z]";

/**
 * `token_list_downcase/1` as one pattern: tokens separated by commas, with
 * spaces and tabs around the commas and empty elements between them.
 */
const tokenListPattern = new RegExp(
  `^[ \\t,]*(?:${tcharClass}+(?:[ \\t]*,[ \\t,]*${tcharClass}+)*[ \\t]*(?:,[ \\t,]*)?)?$`,
);
const tokenPattern = new RegExp(`${tcharClass}+`, "g");

const downcaseTokens = (value: Uint8Array): ReadonlyArray<string> | string => {
  const text = latin1(value);
  if (!tokenListPattern.test(text)) return "invalid_token_list";
  const tokens = Arr.map(Array.from(Str.matchAll(text, tokenPattern)), ([token]) =>
    lowerAscii(token),
  );
  return tokens.length === 0 ? "empty_token_list" : tokens;
};

const onlyDigits = (value: Uint8Array): boolean => value.length > 0 && value.every(isDigit);

const unallowedTrailers = new Set([
  "content-encoding",
  "content-length",
  "content-range",
  "content-type",
  "trailer",
  "transfer-encoding",
  "cache-control",
  "expect",
  "host",
  "max-forwards",
  "pragma",
  "range",
  "te",
  "if-match",
  "if-none-match",
  "if-modified-since",
  "if-unmodified-since",
  "if-range",
  "authorization",
  "proxy-authenticate",
  "proxy-authorization",
  "www-authenticate",
  "cookie",
  "set-cookie",
  "age",
  "expires",
  "date",
  "location",
  "retry-after",
  "vary",
  "warning",
]);

// ── Chunk lines ──────────────────────────────────────────────────────────

/** `chunk_size/1`: at most 16 hexadecimal digits. */
const chunkSize = (
  data: Uint8Array,
): { readonly size: number; readonly rest: Uint8Array } | "more" | "error" => {
  if (!isHexDigit(data[0] ?? 0)) return "error";
  let size = 0;
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index] ?? 0;
    if (!isHexDigit(byte)) return { size, rest: data.subarray(index) };
    if (index === 16) return "error";
    size = size * 16 + hexValue(byte);
  }
  return "more";
};

type ExtensionState =
  | "start"
  | "separator"
  | "name_start"
  | "name"
  | "name_bws"
  | "value_start"
  | "token"
  | "quoted"
  | "quoted_pair";

type Rule = readonly [test: (byte: number) => boolean, next: ExtensionState];

const isSemicolon = (byte: number): boolean => byte === 59;
const isEquals = (byte: number): boolean => byte === 61;
const isQuote = (byte: number): boolean => byte === 34;
const isBackslash = (byte: number): boolean => byte === 92;
const isQuotedText = (byte: number): boolean =>
  byte === 9 ||
  byte === 32 ||
  byte === 33 ||
  (byte >= 35 && byte <= 91) ||
  (byte >= 93 && byte <= 126) ||
  byte >= 128;
const isQuotedPairText = (byte: number): boolean =>
  byte === 9 || (byte >= 32 && byte <= 126) || byte >= 128;

/**
 * The transitions of `chunk_extensions/2` for each state. The tests of one
 * state never match the same byte, so the order inside a state does not
 * matter.
 */
const extensionRules: Readonly<Record<ExtensionState, ReadonlyArray<Rule>>> = {
  start: [
    [isSemicolon, "name_start"],
    [isWhitespace, "separator"],
  ],
  separator: [
    [isSemicolon, "name_start"],
    [isWhitespace, "separator"],
  ],
  name_start: [
    [isWhitespace, "name_start"],
    [isTchar, "name"],
  ],
  name: [
    [isSemicolon, "name_start"],
    [isWhitespace, "name_bws"],
    [isEquals, "value_start"],
    [isTchar, "name"],
  ],
  name_bws: [
    [isSemicolon, "name_start"],
    [isWhitespace, "name_bws"],
    [isEquals, "value_start"],
  ],
  value_start: [
    [isWhitespace, "value_start"],
    [isTchar, "token"],
    [isQuote, "quoted"],
  ],
  token: [
    [isSemicolon, "name_start"],
    [isWhitespace, "separator"],
    [isTchar, "token"],
  ],
  quoted: [
    [isQuote, "start"],
    [isBackslash, "quoted_pair"],
    [isQuotedText, "quoted"],
  ],
  quoted_pair: [[isQuotedPairText, "quoted"]],
};

/** The states in which a CRLF ends the chunk line. */
const lineEndStates = new Set<ExtensionState>(["start", "name", "token"]);

/** `chunk_extensions/2`: the rest after the CRLF of the chunk line. */
const chunkExtensions = (data: Uint8Array): Uint8Array | "more" | "error" => {
  let state: ExtensionState = "start";
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index] ?? 0;
    if (byte === CR && lineEndStates.has(state)) {
      if (index + 1 === data.length) return "more";
      if (data[index + 1] === LF) return data.subarray(index + 2);
    }
    const rule: Option.Option<Rule> = Arr.findFirst(extensionRules[state], ([test]) => test(byte));
    if (rule._tag === "None") return "error";
    state = rule.value[1];
  }
  return "more";
};

// ── The decoder ──────────────────────────────────────────────────────────

interface Http1Decoder {
  /** `handle_data/2`: the bytes of one read. */
  readonly handleData: (bytes: Uint8Array) => DecodeResult;
  /** `handle_close/1`: the peer closed the connection. */
  readonly handleClose: () => DecodeResult;
  /** `true` after the decoder closed the connection (an error, `connection: close` or HTTP/1.0). */
  readonly closed: () => boolean;
}

const newRequest = (): RequestState => ({
  state: "status",
  minorVersion: null,
  status: null,
  headersBuffer: [],
  headersSize: 0,
  contentLength: null,
  connection: [],
  transferEncoding: [],
  body: null,
});

/** Whether the connection stays open after a response (`request_done/2`). */
const keepsConnection = (current: RequestState): boolean => {
  if (current.connection.includes("close")) return false;
  if ((current.minorVersion ?? 0) >= 1) return true;
  return current.connection.includes("keep-alive") && current.transferEncoding.length === 0;
};

/** HEAD, 204, 304 and a 2xx answer to CONNECT have no body. */
const isBodyless = (status: number, method: string): boolean =>
  method === "HEAD" ||
  status === 204 ||
  status === 304 ||
  (method === "CONNECT" && status >= 200 && status <= 299);

/** The body kinds without framing: interim, switching, and bodyless responses. */
const unframedBody = (status: number, method: string): Body | undefined => {
  if (status === 101) return { kind: "single" };
  if (status >= 100 && status <= 199) return { kind: "informational" };
  return isBodyless(status, method) ? { kind: "none" } : undefined;
};

/** `message_body/1`: the framing of the body. */
const messageBody = (current: RequestState, method: string): Body | string => {
  const unframed = unframedBody(current.status ?? 0, method);
  if (unframed !== undefined) return unframed;
  const encodings = current.transferEncoding;
  if (encodings.length > 0 && current.contentLength !== null) {
    return "transfer_encoding_and_content_length";
  }
  if (encodings.length > 0) {
    return encodings.at(-1) === "chunked"
      ? { kind: "chunked", state: null }
      : { kind: "untilClosed" };
  }
  return current.contentLength === null
    ? { kind: "untilClosed" }
    : { kind: "contentLength", remaining: current.contentLength };
};

/** `store_header/3`: the headers that change the framing. */
const storeHeader = (current: RequestState, name: string, value: Uint8Array): Step => {
  if (name === "content-length") {
    if (current.contentLength !== null) return "more_than_one_content_length_header";
    if (!onlyDigits(value)) return "invalid_content_length_header";
    current.contentLength = Number(latin1(value));
    return undefined;
  }
  if (name !== "connection" && name !== "transfer-encoding") return undefined;
  const tokens = downcaseTokens(value);
  if (typeof tokens === "string") return tokens;
  (name === "connection" ? current.connection : current.transferEncoding).push(...tokens);
  return undefined;
};

const checkLineSize = (size: number): Step =>
  size <= maxHeaderListSize ? undefined : "response_line_too_long";
const checkHeaderSize = (size: number): Step =>
  size <= maxHeaderListSize ? undefined : "max_header_list_size_exceeded";

/** One decoder for one request with `method`. */
export const makeHttp1Decoder = (method: string): Http1Decoder => {
  let request: RequestState | null = newRequest();
  let buffer: Uint8Array = empty;
  let isClosed = false;
  let events: Array<ResponseEvent> = [];

  const closeAfterResponse = (): void => {
    if (request !== null) {
      events.push({ type: "error", reason: new PosixReason({ name: "closed" }) });
    }
    request = null;
    isClosed = true;
  };

  const requestDone = (current: RequestState): void => {
    request = null;
    events.push({ type: "done" });
    if (!keepsConnection(current)) closeAfterResponse();
  };

  const addBody = (data: Uint8Array): void => {
    if (data.length > 0) events.push({ type: "data", data: data.slice() });
  };

  const bufferResponseLine = (current: RequestState, data: Uint8Array, body: Body | null): Step => {
    const failed = checkLineSize(data.length);
    if (failed !== undefined) return failed;
    buffer = data;
    if (body !== null) current.body = body;
    return undefined;
  };

  const nextRequest = (data: Uint8Array): Bounce => {
    const current = request;
    if (isClosed || (current === null && data.length === 0)) {
      buffer = empty;
      return undefined;
    }
    if (current === null) return "unexpected_data";
    return bounce(() => decodeStatus(current, data));
  };

  /** Adds the bytes of a header line to the header section size. */
  const countHeaderBytes = (current: RequestState, consumed: number): Step => {
    const failed = checkHeaderSize(current.headersSize + consumed);
    if (failed === undefined) current.headersSize += consumed;
    return failed;
  };

  /** Keeps a partial header line for the next read. */
  const waitForHeaderLine = (current: RequestState, rest: Uint8Array, body: Body | null): Step => {
    const failed = checkHeaderSize(current.headersSize + rest.length);
    if (failed !== undefined) return failed;
    if (body !== null) current.body = body;
    buffer = rest;
    return undefined;
  };

  const endTrailers = (current: RequestState, rest: Uint8Array): Bounce => {
    const trailers = Arr.filter(current.headersBuffer, ([name]) => !unallowedTrailers.has(name));
    if (trailers.length > 0) events.push({ type: "headers", headers: trailers });
    requestDone(current);
    return bounce(() => nextRequest(rest));
  };

  const decodeTrailers = (current: RequestState, data: Uint8Array): Bounce => {
    let rest = data;
    for (;;) {
      const line = decodeHeader(rest);
      if (line.kind === "error") return "invalid_trailer_header";
      if (line.kind === "more")
        return waitForHeaderLine(current, rest, { kind: "chunked", state: "trailer" });
      const failed = countHeaderBytes(current, rest.length - line.rest.length);
      if (failed !== undefined) return failed;
      if (line.kind === "eof") return endTrailers(current, line.rest);
      current.headersBuffer.push(line.header);
      rest = line.rest;
    }
  };

  const decodeInformational = (current: RequestState, data: Uint8Array): Bounce => {
    if ((current.minorVersion ?? 0) < 1 && current.transferEncoding.length > 0) {
      closeAfterResponse();
      return undefined;
    }
    Object.assign(current, newRequest());
    buffer = empty;
    return bounce(() => decodeStatus(current, data));
  };

  const decodeContentLength = (
    current: RequestState,
    remaining: number,
    data: Uint8Array,
  ): Bounce => {
    if (remaining > data.length) {
      current.body = { kind: "contentLength", remaining: remaining - data.length };
      addBody(data);
      return undefined;
    }
    addBody(data.subarray(0, remaining));
    requestDone(current);
    return bounce(() => nextRequest(data.subarray(remaining)));
  };

  const decodeBody = (current: RequestState, body: Body, data: Uint8Array): Bounce => {
    switch (body.kind) {
      case "none":
        requestDone(current);
        return bounce(() => nextRequest(data));
      case "informational":
        return decodeInformational(current, data);
      case "single":
        addBody(data);
        requestDone(current);
        return undefined;
      case "untilClosed":
        addBody(data);
        return undefined;
      case "contentLength":
        return decodeContentLength(current, body.remaining, data);
      case "chunked":
        return bounce(() => decodeChunked(current, body.state, data));
    }
  };

  /** `{:chunked, :crlf}`: the CRLF after the data of a chunk. */
  const decodeChunkEnd = (current: RequestState, data: Uint8Array): Bounce => {
    if (data[0] === CR && data[1] === LF) {
      current.body = { kind: "chunked", state: null };
      return bounce(() => decodeChunked(current, null, data.subarray(2)));
    }
    if (data.length >= 2) return "missing_crlf_after_chunk";
    buffer = data;
    return undefined;
  };

  /** `{:chunked, nil}`: the chunk size line. */
  const decodeChunkLine = (current: RequestState, data: Uint8Array): Bounce => {
    if (data.length === 0) {
      buffer = empty;
      current.body = { kind: "chunked", state: null };
      return undefined;
    }
    const size = chunkSize(data);
    if (size === "error") return "invalid_chunk_size";
    const rest = size === "more" ? "more" : chunkExtensions(size.rest);
    if (size === "more" || rest === "more") {
      return bufferResponseLine(current, data, { kind: "chunked", state: null });
    }
    if (rest === "error") return "invalid_chunk_size";
    const failed = checkLineSize(data.length - rest.length);
    if (failed !== undefined) return failed;
    const next: ChunkState = size.size === 0 ? "trailer" : size.size;
    return bounce(() => decodeChunked(current, next, rest));
  };

  /** `{:chunked, length}`: the data of a chunk. */
  const decodeChunkData = (current: RequestState, length: number, data: Uint8Array): Bounce => {
    if (length > data.length) {
      buffer = empty;
      current.body = { kind: "chunked", state: length - data.length };
      addBody(data);
      return undefined;
    }
    addBody(data.subarray(0, length));
    current.body = { kind: "chunked", state: "crlf" };
    return bounce(() => decodeChunkEnd(current, data.subarray(length)));
  };

  const decodeChunked = (current: RequestState, state: ChunkState, data: Uint8Array): Bounce => {
    if (state === "trailer") return bounce(() => decodeTrailers(current, data));
    if (state === "crlf") return decodeChunkEnd(current, data);
    if (state === null) return decodeChunkLine(current, data);
    return decodeChunkData(current, state, data);
  };

  /** The end of the header section: the headers event, then the body. */
  const endHeaders = (current: RequestState, rest: Uint8Array): Bounce => {
    events.push({ type: "headers", headers: current.headersBuffer });
    current.state = "body";
    current.headersBuffer = [];
    current.headersSize = 0;
    buffer = empty;
    return decodeBodyState(current, rest);
  };

  const decodeHeaders = (current: RequestState, data: Uint8Array): Bounce => {
    let rest = data;
    for (;;) {
      const line = decodeHeader(rest);
      if (line.kind === "error") return "invalid_header";
      if (line.kind === "more") return waitForHeaderLine(current, rest, null);
      const failed = countHeaderBytes(current, rest.length - line.rest.length);
      if (failed !== undefined) return failed;
      if (line.kind === "eof") return endHeaders(current, line.rest);
      const stored = storeHeader(current, line.header[0], line.header[1]);
      if (stored !== undefined) return stored;
      current.headersBuffer.push(line.header);
      rest = line.rest;
    }
  };

  const decodeStatus = (current: RequestState, data: Uint8Array): Bounce => {
    const line = decodeStatusLine(data);
    if (line.kind === "error") return "invalid_status_line";
    if (line.kind === "more") return bufferResponseLine(current, data, null);
    const failed = checkLineSize(data.length - line.rest.length);
    if (failed !== undefined) return failed;
    current.minorVersion = line.minor;
    current.status = line.status;
    current.state = "headers";
    events.push({ type: "status", status: line.status });
    return bounce(() => decodeHeaders(current, line.rest));
  };

  /** `decode(:body, ...)`: the stored framing, or the framing of the headers. */
  const decodeBodyState = (current: RequestState, data: Uint8Array): Bounce => {
    const body = current.body ?? messageBody(current, method);
    if (typeof body === "string") return body;
    current.body = body;
    return bounce(() => decodeBody(current, body, data));
  };

  const decode = (current: RequestState, data: Uint8Array): Bounce => {
    switch (current.state) {
      case "status":
        return bounce(() => decodeStatus(current, data));
      case "headers":
        return bounce(() => decodeHeaders(current, data));
      case "body":
        return decodeBodyState(current, data);
    }
  };

  const finish = (step: Step): DecodeResult => {
    const result = events;
    events = [];
    if (step === undefined) return { events: result, error: undefined };
    isClosed = true;
    return {
      events: result,
      error: typeof step === "string" ? new ProtocolReason({ name: step }) : step,
    };
  };

  return {
    handleData: (bytes) => {
      if (isClosed) return finish(new PosixReason({ name: "closed" }));
      if (request === null) return finish("unexpected_data");
      return finish(settle(decode(request, concat(buffer, bytes))));
    },
    handleClose: () => {
      if (isClosed) return finish(new PosixReason({ name: "closed" }));
      const untilClosed = request?.body?.kind === "untilClosed";
      request = null;
      if (!untilClosed) return finish(new PosixReason({ name: "closed" }));
      events.push({ type: "done" });
      isClosed = true;
      return finish(undefined);
    },
    closed: () => isClosed,
  };
};
