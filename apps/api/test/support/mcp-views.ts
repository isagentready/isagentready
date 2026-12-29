/**
 * The HTML of the scorecard and the tool results that an MCP App view gets.
 * They come from the MCP endpoint of the Worker in memory. Each domain is a
 * domain of the product.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { burstLimit, faviconDoubles, memoryRequestQuota, serve } from "./app.ts";
import { makeRecorder, testServices } from "./harness.ts";
import { completedWorkflowScan as completedScan, completeResult } from "./results.ts";

export type Fields = Readonly<Record<string, unknown>>;

const V2_URI = "ui://isagentready/score-report-v2.html";
export const SITE = "https://isagentready.com";

const encode = Schema.encodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** The value as JSON text, or the empty string. */
export const jsonOf = (value: unknown): string => Option.getOrElse(encode(value), () => "");

/** The value of a JSON text, or `null`. */
export const parseJson = (text: string): unknown => Option.getOrNull(decode(text));

export const fieldsOf = (value: unknown): Fields =>
  Predicate.isObject(value) && !Arr.isArray(value) ? value : {};

export const listOf = (value: unknown): ReadonlyArray<unknown> => (Arr.isArray(value) ? value : []);

/** A string or number field as text, or the empty string. */
export const textOf = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? `${value}` : "";

const rpc = (method: string, params: Fields) =>
  Effect.gen(function* () {
    const response = yield* serve(
      new Request(`${SITE}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: jsonOf({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const text = yield* Effect.promise(() => response.text());
    return fieldsOf(fieldsOf(parseJson(text))["result"]);
  });

const callTool = (name: string, args: Fields) => rpc("tools/call", { name, arguments: args });

const compare = (left: string, right: string) =>
  callTool("compare_websites", { url_a: `https://${left}`, url_b: `https://${right}` });

const readComparison = (left: string, right: string) =>
  callTool("get_comparison_results", { url_a: `https://${left}`, url_b: `https://${right}` });

const scanResults = (args: Fields) => callTool("get_scan_results", args);

/** The HTML of version 2 of the scorecard, and one tool result for each state of a view. */
export const viewFixtures = Effect.gen(function* () {
  const recorder = yield* makeRecorder;
  const open = yield* Ref.make(true);
  return yield* Effect.gen(function* () {
    yield* completedScan("isagentready.com", completeResult(["1.2", "2.3", "3.1"]));
    yield* completedScan("webmcpaudit.com", completeResult(["1.8"]));
    yield* completedScan("fallow.tools", completeResult(["1.2"]));
    const read = yield* rpc("resources/read", { uri: V2_URI });
    const current = { domain: "isagentready.com", contract_version: "4.0" };
    return {
      card: textOf(fieldsOf(listOf(read["contents"])[0])["text"]),
      results: {
        v4: yield* scanResults(current),
        v4Dutch: yield* scanResults({ ...current, locale: "nl" }),
        v3: yield* scanResults({ domain: "isagentready.com" }),
        blocked: yield* scanResults({ domain: "webmcpaudit.com", contract_version: "4.0" }),
        notFound: yield* scanResults({ domain: "docs.isagentready.com" }),
        comparisonNotFound: yield* readComparison("isagentready.com", "docs.isagentready.com"),
        started: yield* callTool("scan_website", { url: "https://docs.isagentready.com" }),
        toolError: yield* scanResults({ ...current, contract_version: "9.9" }),
        compared: yield* compare("isagentready.com", "fallow.tools"),
        notComparable: yield* compare("isagentready.com", "webmcpaudit.com"),
        comparing: yield* compare("isagentready.com", "docs.isagentready.com"),
      },
    };
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        testServices(recorder),
        memoryRequestQuota(new Map()),
        burstLimit(open),
        faviconDoubles(),
      ),
    ),
  );
});
