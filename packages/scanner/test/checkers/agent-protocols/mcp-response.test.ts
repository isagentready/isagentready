/**
 * Tests of `MCPResponse.decode/2`. The Elixir suite tests it through the
 * live verification tests; these cases cover each rule of the decoder and
 * malformed streams.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import type { JsonResponse } from "../../../src/fetcher.ts";
import type { JsonValue } from "../../../src/json.ts";
import {
  decodeMcpResponse,
  isEventStream,
} from "../../../src/checkers/agent-protocols/mcp-response.ts";
import { repeat } from "../../support/text.ts";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";

const response = (body: JsonValue, type = "text/event-stream"): JsonResponse => ({
  final_url: "https://example.com/mcp",
  headers: { "content-type": type },
  status: 200,
  body,
});

const invalid = Symbol("invalid");

const bodyOf = (body: JsonValue, id = 1): JsonValue | typeof invalid => {
  const decoded = decodeMcpResponse(response(body), id);
  return Result.isSuccess(decoded) ? decoded.success.body : invalid;
};

const message = '{"jsonrpc":"2.0","id":1,"result":{}}';

describe("MCPResponse", () => {
  it("detects the event stream media type", () => {
    expect(isEventStream("text/event-stream")).toBe(true);
    expect(isEventStream(" Text/Event-Stream ; charset=utf-8")).toBe(true);
    expect(isEventStream("text/event-streams")).toBe(false);
    expect(isEventStream("application/json")).toBe(false);
    expect(isEventStream("")).toBe(false);
  });

  it("keeps a JSON response as it is", () => {
    const json = response({ jsonrpc: "2.0", id: 1 }, "application/json");
    expect(decodeMcpResponse(json, 1)).toEqual(Result.succeed(json));
  });

  it("reads the response message of a valid stream", () => {
    expect(bodyOf(`event: message\ndata: ${message}\n\n`)).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {},
    });
    expect(bodyOf(`﻿data:${message}\r\n\r\n`)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(bodyOf(`data: {"jsonrpc":"2.0",\ndata: "id":1}\n\n`)).toEqual({ jsonrpc: "2.0", id: 1 });
    expect(
      bodyOf(
        `: comment\n\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: ${message}\n\n\n\n`,
      ),
    ).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  it.each<readonly [string, JsonValue]>([
    ["no final blank line", `data: ${message}\n`],
    ["no data", "event: message\n\n"],
    ["a data line without JSON-RPC", "event: message\ndata: {}\n\n"],
    ["invalid JSON", "data: {\n\n"],
    ["a JSON array", "data: []\n\n"],
    ["another id", `data: {"jsonrpc":"2.0","id":2}\n\n`],
    ["a string id", `data: {"jsonrpc":"2.0","id":"1"}\n\n`],
    ["two responses", `data: ${message}\n\ndata: ${message}\n\n`],
    ["a request with an id", `data: {"jsonrpc":"2.0","id":1,"method":"x"}\n\n`],
    ["version 1.0", `data: {"jsonrpc":"1.0","id":1}\n\n`],
    ["too many events", `${repeat(": c\n\n", 100)}data: ${message}\n\n`],
    ["an event over 64 KiB", `data: ${message}\n: ${repeat("a", 65_536)}\n\n`],
    ["a body over 256 KiB", `data: ${message}\n\n${repeat(": c\n", 65_536)}\n\n`],
    ["a JSON body", { jsonrpc: "2.0", id: 1 }],
  ])("rejects a stream with %s", (_name, body) => {
    expect(bodyOf(body)).toBe(invalid);
  });

  it("ignores a data line without a colon, as the Elixir decoder does", () => {
    expect(bodyOf(`data\ndata: ${message}\n\n`)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  });

  // MCP 2025-11-25, "Sending Messages to the Server": a server SHOULD first send
  // an event with an ID and an empty `data` field.
  it.each([
    ["an ID", "id: 1\ndata: \n\n"],
    ["an ID and a retry time", "id: 1\nretry: 3000\ndata:\n\n"],
    ["CR LF line ends", "id: 1\r\ndata: \r\n\r\n"],
  ])("ignores an event with an empty data field and %s", (_name, event) => {
    expect(bodyOf(`${event}data: ${message}\n\n`)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(bodyOf(event)).toBe(invalid);
  });

  it("rejects an event with data that is only a line feed or a space", () => {
    expect(bodyOf(`data:\ndata:\n\ndata: ${message}\n\n`)).toBe(invalid);
    expect(bodyOf(`data:  \n\ndata: ${message}\n\n`)).toBe(invalid);
    // A line without a colon is an empty data field too.
    expect(bodyOf(`id: 1\ndata\ndata:\n\ndata: ${message}\n\n`)).toBe(invalid);
  });

  it("accepts the maximum number of events", () => {
    expect(bodyOf(`${repeat(": c\n\n", 99)}data: ${message}\n\n`)).not.toBe(invalid);
  });

  it.each([
    ["many empty data lines", 2_500, (size: number) => repeat("data:\n", size)],
    ["many leading newlines", 12_500, (size: number) => `${repeat("\n", size)}data: x\n\n`],
  ] as const)(
    "reads a hostile stream (%s) in linear time",
    scalingTestOptions,
    (_name, size, make) => {
      expectLinearTime(size, make, bodyOf);
    },
  );
});
