/**
 * Port of `AgentProtocols.MCPResponse`: reads the JSON-RPC response of a
 * live MCP request from a JSON body or from a bounded `text/event-stream`
 * body.
 *
 * The decoder follows the Elixir rules, not the full WHATWG event stream
 * algorithm of `effect/encoding/Sse`: the stream must end with a blank line,
 * only `data:` lines count, each event with data must hold one JSON-RPC
 * message, and exactly one message must carry the request id. The two
 * algorithms give other results on malformed streams (a `data` line without
 * a colon, a last event without a blank line), and the checkpoint must stay
 * the same as in Elixir. Each step is a split or a prefix test, so the time
 * is linear in the body size, and the body is at most 256 KiB.
 *
 * Deliberate correction: Elixir rejects a stream with an event that has an
 * empty `data` field. MCP 2025-11-25 tells a server to start a stream with
 * such an event, so that the client can reconnect. The event holds no
 * JSON-RPC message, so the port ignores it. Two empty `data:` lines, or a
 * `data` line without a colon beside an empty `data:` line, stay invalid. An
 * event with only `data` lines without a colon stays ignored, as in Elixir.
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { byteSize, downcase, trim } from "../../elixir.ts";
import type { JsonResponse } from "../../fetcher.ts";
import { decodeJson, isJsonObject, type JsonValue } from "../../json.ts";
import type { JsonObject } from "./module.ts";
import { jsonField } from "./support.ts";

const maxBytes = 262_144;
const maxEvents = 100;
const maxEventBytes = 65_536;
const utf8Bom = "﻿";

/** The decode error atoms of `decode/2`. */
export type McpResponseError = "invalid_sse_response";

/** `event_stream?/1`: the media type of a `Content-Type` value is `text/event-stream`. */
export const isEventStream = (type: string): boolean => {
  const separator = Str.indexOf(";")(type);
  const media = separator._tag === "Some" ? Str.slice(type, 0, separator.value) : type;
  return downcase(trim(media)) === "text/event-stream";
};

type Decoded = { readonly ok: true; readonly message: JsonObject | null } | { readonly ok: false };

const invalid: Decoded = { ok: false };

const decodeMessage = (data: string): Decoded => {
  const decoded = decodeJson(data);
  if (Result.isFailure(decoded) || !isJsonObject(decoded.success)) {
    return invalid;
  }
  const message = decoded.success;
  if (jsonField(message, "jsonrpc") !== "2.0") {
    return invalid;
  }
  if (typeof jsonField(message, "method") === "string") {
    return jsonField(message, "id") === undefined ? { ok: true, message } : invalid;
  }
  return jsonField(message, "id") === undefined ? invalid : { ok: true, message };
};

const decodeEvent = (event: string): Decoded => {
  if (byteSize(event) > maxEventBytes) {
    return invalid;
  }
  const lines = Str.split(event, "\n");
  const data = Arr.flatMap(lines, (line): ReadonlyArray<string> => {
    if (Str.startsWith(line, "data: ")) {
      return [Str.slice(line, 6)];
    }
    return Str.startsWith(line, "data:") ? [Str.slice(line, 5)] : [];
  });
  const text = Arr.join(data, "\n");
  return data.length === 0 || (text === "" && !Arr.contains(lines, "data"))
    ? { ok: true, message: null }
    : decodeMessage(text);
};

/** `String.replace_prefix/3` of the BOM, then CR LF and CR to LF. */
const normalize = (body: string): string => {
  const withoutBom = Str.startsWith(body, utf8Bom) ? Str.slice(body, 1) : body;
  return Str.replace(Str.replace(withoutBom, /\r\n/g, "\n"), /\r/g, "\n");
};

const sameId = (left: unknown, right: unknown): boolean => left === right;

/** The JSON-RPC messages of the events, or `undefined` when one event is invalid. */
const eventMessages = (events: ReadonlyArray<string>): ReadonlyArray<JsonObject> | undefined => {
  const messages: Array<JsonObject> = [];
  for (const event of events) {
    const decoded = decodeEvent(event);
    if (!decoded.ok) {
      return undefined;
    }
    if (decoded.message !== null) {
      messages.push(decoded.message);
    }
  }
  return messages;
};

/** The one message with an `id`, when it is the request id. */
const responseMessage = (
  messages: ReadonlyArray<JsonObject>,
  id: number,
): JsonObject | undefined => {
  const responses = Arr.filter(messages, (message) => jsonField(message, "id") !== undefined);
  const [message] = responses;
  return responses.length === 1 && message !== undefined && sameId(jsonField(message, "id"), id)
    ? message
    : undefined;
};

/** The events of a bounded stream that ends with a blank line, or `undefined`. */
const streamEvents = (raw: JsonValue): ReadonlyArray<string> | undefined => {
  if (typeof raw !== "string" || byteSize(raw) > maxBytes) {
    return undefined;
  }
  const body = normalize(raw);
  const events = Arr.filter(Str.split(body, "\n\n"), (event) => event !== "");
  return Str.endsWith(body, "\n\n") && events.length <= maxEvents ? events : undefined;
};

const decodeStream = (
  response: JsonResponse,
  id: number,
): Result.Result<JsonResponse, McpResponseError> => {
  const events = streamEvents(response.body);
  const messages = events === undefined ? undefined : eventMessages(events);
  const message = messages === undefined ? undefined : responseMessage(messages, id);
  return message === undefined
    ? Result.fail("invalid_sse_response")
    : Result.succeed({ ...response, body: message });
};

/**
 * `decode/2`: the response with the JSON-RPC message of request `id` as the
 * body. A response that is not an event stream stays the same.
 */
export const decodeMcpResponse = (
  response: JsonResponse,
  id: number,
): Result.Result<JsonResponse, McpResponseError> =>
  isEventStream(response.headers["content-type"] ?? "")
    ? decodeStream(response, id)
    : Result.succeed(response);
