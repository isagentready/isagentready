/**
 * The result shapes of an MCP tool call: `tool_json/1` and `tool_error/1`
 * of `McpController`.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import { decodeJson, encodeJson, jsonText } from "../http/frame/json.ts";
import type { Fields } from "./protocol.ts";

/** A JSON value with the keys of each object in sorted order, as Phoenix encodes a small map. */
const sortedJson = (value: unknown): unknown => {
  if (Arr.isArray(value)) {
    return Arr.map(value, sortedJson);
  }
  if (Predicate.isObject(value)) {
    return Record.fromEntries(
      Arr.map(Arr.sort(Record.keys(value), Order.String), (key) => [key, sortedJson(value[key])]),
    );
  }
  return value;
};

/** `Jason.encode!/1` of a JSON value, with the key order of a small Elixir map. */
export const sortedJsonText = (value: unknown): string => jsonText(sortedJson(value));

/** `tool_json/1`: the JSON text and the structured content of a value. */
export const toolJson = (value: unknown): Fields => {
  // `Jason.encode!/1` and `Jason.decode!/1`: only the JSON form of the value stays.
  const structured = Option.getOrNull(Option.flatMap(encodeJson(value), decodeJson));
  return {
    content: [{ type: "text", text: sortedJsonText(structured) }],
    structuredContent: structured,
  };
};

/** `tool_error/1`. */
export const toolError = (message: string): Fields => ({
  content: [{ type: "text", text: message }],
  isError: true,
});
