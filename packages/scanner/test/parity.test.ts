/**
 * Replays the inputs of `parity/oracle.exs` against the TypeScript ports and
 * compares each result with the result of the Elixir code. Regenerate the
 * fixture with the command in `parity/oracle.exs`.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import { byteSize, downcase, length, slice, trim } from "../src/elixir.ts";
import { TransportError } from "../src/fetch-errors.ts";
import { normalizeHeaders, sanitizeTextBody } from "../src/fetcher.ts";
import { splitHeaderSegments } from "../src/header-segments.ts";
import {
  effectiveRobotRule,
  extractBaseUrl,
  extractDomain,
  isEffectiveDisallowPattern,
  isHtmlDocument,
  isValidProductToken,
  parseRobotsBlocks,
  parseRobotsRecord,
  type ReasonTerm,
  reasonSlug,
  type RobotRule,
  robotGroupForAgent,
  robotMatchTarget,
  robotPathMatch,
  visibleText,
} from "../src/helpers.ts";
import { isValidToolName, scanSensitiveData } from "../src/html-analyzer.ts";
import {
  flattenEntities,
  flattenSchemaEntities,
  jsonLdScripts,
  parseJsonLd,
} from "../src/html-metadata.ts";
import { decodeJson, isJsonArray, isJsonObject, type JsonValue } from "../src/json.ts";
import { invalidValue, type LinkValue, parseLinkHeader } from "../src/link-header.ts";
import { origin, sameOrigin, sameSite } from "../src/origin.ts";
import {
  type BareItem,
  type DictionaryItem,
  parseBareItem,
  parseDictionary,
} from "../src/structured-fields.ts";
import { truncateBytes } from "../src/text.ts";
import { isInetAddress, newUri, parseUri, type Uri } from "../src/uri.ts";
import { detectWaf } from "../src/waf.ts";
import resultsText from "./parity/elixir-results.json?raw";

interface ParityCase {
  readonly fn: string;
  readonly args: ReadonlyArray<JsonValue>;
  readonly result: JsonValue;
}

const decoded = decodeJson(resultsText);
const cases: ReadonlyArray<ParityCase> =
  Result.isSuccess(decoded) && isJsonArray(decoded.success)
    ? Arr.flatMap(decoded.success, (entry) =>
        isJsonObject(entry) && typeof entry["fn"] === "string" && isJsonArray(entry["args"])
          ? [{ fn: entry["fn"], args: entry["args"], result: entry["result"] ?? null }]
          : [],
      )
    : [];

const str = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");
const num = (value: JsonValue | undefined): number => (typeof value === "number" ? value : 0);
const list = (value: JsonValue | undefined): ReadonlyArray<JsonValue> =>
  isJsonArray(value) ? value : [];

const uriJson = (uri: Uri): JsonValue => ({
  scheme: uri.scheme ?? null,
  userinfo: uri.userinfo ?? null,
  host: uri.host ?? null,
  port: uri.port ?? null,
  path: uri.path ?? null,
  query: uri.query ?? null,
  fragment: uri.fragment ?? null,
});

const rulesOf = (value: JsonValue | undefined): ReadonlyArray<RobotRule> =>
  Arr.flatMap(list(value), (rule) => {
    const [directive, pattern] = list(rule);
    return directive === "allow" || directive === "disallow"
      ? [[directive, str(pattern)] as const]
      : [];
  });

const rulesJson = (rules: ReadonlyArray<RobotRule>): JsonValue =>
  Arr.map(rules, ([directive, pattern]) => [directive, pattern]);

const bareJson = (item: BareItem | DictionaryItem): JsonValue => {
  switch (item.kind) {
    case "binary":
      return { kind: "binary", value: Array.from(item.value) };
    case "inner_list":
      return { kind: "inner_list", value: Arr.map(item.value, bareJson) };
    default:
      return { kind: item.kind, value: item.value };
  }
};

const linkValueJson = (value: LinkValue): JsonValue =>
  value === invalidValue ? { invalid: true } : value;

const reasonTerm = (value: JsonValue | undefined): ReasonTerm => {
  if (isJsonObject(value)) {
    if (typeof value["atom"] === "string") {
      return value["atom"];
    }
    if (isJsonArray(value["tuple"])) {
      return Arr.map(value["tuple"], reasonTerm);
    }
    if (value["struct"] === "transport_error") {
      return new TransportError({ reason: "timeout" });
    }
  }
  return value;
};

type Evaluator = (args: ReadonlyArray<JsonValue>) => JsonValue;

/** The TypeScript port of each recorded Elixir function, with the same JSON shape as the oracle. */
const evaluators: Readonly<Record<string, Evaluator>> = {
  "uri.parse": ([first]) => uriJson(parseUri(str(first))),
  "uri.new": ([first]) => {
    const parsed = newUri(str(first));
    return parsed.ok ? { ok: uriJson(parsed.uri) } : { error: parsed.part };
  },
  "inet.parse_address": ([first]) => isInetAddress(str(first)),
  "origin.same_origin": ([first, second]) => sameOrigin(first, second),
  "origin.same_site": ([first, second]) => sameSite(first, second),
  "origin.origin": ([first]) => {
    const tuple = origin(first);
    return tuple === undefined ? null : [tuple.scheme, tuple.host, tuple.port];
  },
  "elixir.trim": ([first]) => trim(str(first)),
  "elixir.downcase": ([first]) => downcase(str(first)),
  "elixir.length": ([first]) => length(str(first)),
  "elixir.slice": ([first, second, third]) => slice(str(first), num(second), num(third)),
  "elixir.byte_size": ([first]) => byteSize(str(first)),
  "text.truncate_bytes": ([first, second]) => truncateBytes(str(first), num(second)),
  "helpers.extract_domain": ([first]) => extractDomain(first),
  "helpers.extract_base_url": ([first]) => extractBaseUrl(str(first)),
  "helpers.html_document": ([first]) => isHtmlDocument(str(first)),
  "helpers.parse_robots_blocks": ([first]) => {
    const blocks = parseRobotsBlocks(str(first));
    return Rec.fromEntries(
      Arr.map([...blocks.keys()], (key) => [key, rulesJson(blocks.get(key) ?? [])]),
    );
  },
  "helpers.parse_robots_record": ([first]) => {
    const record = parseRobotsRecord(str(first));
    return record.kind === "record"
      ? { kind: "record", label: record.label, value: record.value }
      : { kind: record.kind };
  },
  "helpers.valid_product_token": ([first]) => isValidProductToken(first),
  "helpers.robot_match_target": ([first]) => robotMatchTarget(str(first)),
  "helpers.robot_path_match": ([first, second]) => robotPathMatch(str(first), str(second)) ?? null,
  "helpers.effective_robot_rule": ([first, second]) => {
    const [directive, pattern] = effectiveRobotRule(rulesOf(first), str(second));
    return [directive, pattern];
  },
  "helpers.effective_disallow_pattern": ([first, second]) =>
    isEffectiveDisallowPattern(rulesOf(first), str(second)),
  "helpers.robot_group_for_agent": ([first, second]) => {
    const blocks = new Map(
      Arr.map(
        Rec.toEntries(isJsonObject(first) ? first : {}),
        ([key, rules]) => [key, rulesOf(rules)] as const,
      ),
    );
    const [key, rules] = robotGroupForAgent(blocks, str(second));
    return [key, rulesJson(rules)];
  },
  "helpers.visible_text": ([first]) => visibleText(first),
  "helpers.reason_slug": ([first, second]) => reasonSlug(str(first), reasonTerm(second)),
  "html_analyzer.valid_tool_name": ([first]) => isValidToolName(str(first)),
  "html_analyzer.sensitive": ([first]) =>
    Arr.map(scanSensitiveData(first), (found) => ({
      pattern: found.pattern,
      match: found.match,
    })),
  "sf.bare_item": ([first]) => {
    const parsed = parseBareItem(str(first));
    return parsed === undefined ? "error" : { item: bareJson(parsed.item), rest: parsed.rest };
  },
  "sf.dictionary": ([first]) => {
    const parsed = parseDictionary(str(first));
    return parsed === undefined
      ? "error"
      : Rec.fromEntries(Arr.map([...parsed], ([key, item]) => [key, bareJson(item)]));
  },
  "header_segments.split": ([first, second]) => [...splitHeaderSegments(str(first), str(second))],
  "link_header.parse": ([first]) =>
    Arr.map(parseLinkHeader(str(first)), (link) => ({
      target: link.target,
      rels: [...link.rels],
      anchor: link.anchor === undefined ? null : linkValueJson(link.anchor),
      params: Rec.fromEntries(
        Arr.map([...link.params], ([key, value]) => [key, linkValueJson(value)]),
      ),
    })),
  "html_metadata.json_ld_scripts": ([first]) => [...jsonLdScripts(str(first))],
  "html_metadata.parse_json_ld": ([first]) => [...parseJsonLd(str(first))],
  "html_metadata.flatten_entities": ([first]) => [...flattenEntities(parseJsonLd(str(first)))],
  "html_metadata.flatten_schema_entities": ([first]) => [
    ...flattenSchemaEntities(parseJsonLd(str(first))),
  ],
  "jason.decode": ([first]) => {
    const value = decodeJson(str(first));
    return Result.isSuccess(value) ? { ok: value.success } : "error";
  },
  "fetcher.sanitize": ([first]) => sanitizeTextBody(Uint8Array.from(Arr.map(list(first), num))),
  "fetcher.normalize_headers": ([first]) =>
    normalizeHeaders(
      Arr.map(list(first), (pair): readonly [string, string] => [
        str(list(pair)[0]),
        str(list(pair)[1]),
      ]),
    ),
  "waf.detect": ([first]) => {
    const page = isJsonObject(first) ? first : {};
    const headers = isJsonObject(page["headers"]) ? page["headers"] : {};
    return detectWaf({
      status: num(page["status"]),
      headers: Rec.map(headers, (value) => str(value)),
      body: str(page["body"]),
    });
  },
};

const evaluate = (fn: string, args: ReadonlyArray<JsonValue>): JsonValue | undefined =>
  evaluators[fn]?.(args);

const functions = [...new Set(Arr.map(cases, (entry) => entry.fn))];

describe("parity with the Elixir scanner", () => {
  it("reads the recorded cases", () => {
    expect(cases.length).toBeGreaterThan(5000);
  });

  it.each(functions)("%s gives the Elixir result for each recorded input", (fn) => {
    const mismatches = Arr.flatMap(
      Arr.filter(cases, (entry) => entry.fn === fn),
      (entry: ParityCase) => {
        const port = evaluate(fn, entry.args);
        return port !== undefined && isDeepEqual(port, entry.result)
          ? []
          : [{ args: entry.args, elixir: entry.result, port: port ?? "no port result" }];
      },
    );
    expect(Arr.take(mismatches, 5)).toEqual([]);
  });
});

const jsonKeys = (value: Readonly<Record<string, JsonValue>>): ReadonlyArray<string> =>
  Arr.filter(Reflect.ownKeys(value), (key): key is string => typeof key === "string");

/** Structural equality of JSON values. Key order does not count, as for Elixir maps. */
const isDeepEqual = (left: JsonValue | undefined, right: JsonValue | undefined): boolean => {
  if (isJsonArray(right)) {
    return (
      isJsonArray(left) &&
      left.length === right.length &&
      Arr.every(right, (item, index) => isDeepEqual(left[index], item))
    );
  }
  if (isJsonObject(right)) {
    if (!isJsonObject(left)) {
      return false;
    }
    const leftKeys = jsonKeys(left);
    return (
      leftKeys.length === jsonKeys(right).length &&
      Arr.every(leftKeys, (key) => right[key] !== undefined && isDeepEqual(left[key], right[key]))
    );
  }
  return left === right;
};
