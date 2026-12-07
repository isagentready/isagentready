/**
 * Port of `AgentProtocols.Support`: shared helpers of the agent protocol
 * modules. Both units use this file, so keep it small and stable.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint } from "../../checkpoint.ts";
import { downcase, elixirMapEntries, takeBytes, trim } from "../../elixir.ts";
import { Fetcher } from "../../fetcher.ts";
import { decodeJson, isJsonObject, type JsonValue } from "../../json.ts";
import { emptyRecord, setOwn } from "../../record.ts";
import { asciiSpace } from "../../regex.ts";
import { type BareItem, type ListItem, parseList } from "../../structured-fields.ts";
import { parseUri } from "../../uri.ts";
import type { JsonObject, Probe } from "./module.ts";

/** A JSON document and the endpoint that served it. */
export interface FoundJson {
  readonly json: JsonObject;
  readonly endpoint: string;
}

const isNonEmptyObject = (json: JsonValue): json is JsonObject =>
  isJsonObject(json) && !Rec.isEmptyRecord(json);

/**
 * `fetch_first_json/4`: fetches the paths in order and returns the first
 * nonempty JSON object. A document that fails the validator stops nothing:
 * the next path is tried. `undefined` stands for `{:error, :not_found}`.
 */
export const fetchFirstJson = (
  paths: ReadonlyArray<string>,
  baseUrl: string,
  validator: (json: JsonObject) => boolean,
): Probe<FoundJson | undefined> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    for (const path of paths) {
      const endpoint = baseUrl + path;
      const result = yield* Effect.result(fetcher.fetchJson(endpoint));
      if (Result.isSuccess(result) && isNonEmptyObject(result.success)) {
        if (validator(result.success)) {
          return { json: result.success, endpoint };
        }
      }
    }
    return undefined;
  });

/** `fetch_first_json_map/3`: the first nonempty JSON object. `undefined` stands for `:not_found`. */
export const fetchFirstJsonMap = (
  paths: ReadonlyArray<string>,
  baseUrl: string,
): Probe<FoundJson | undefined> => fetchFirstJson(paths, baseUrl, () => true);

/** `parse_json/1`: the decoded value, or `undefined` for `:error`. */
export const parseJson = (body: string): { readonly value: JsonValue } | undefined => {
  const decoded = decodeJson(body);
  return Result.isSuccess(decoded) ? { value: decoded.success } : undefined;
};

/** `skip_checkpoint/3`: the conditional skip with the persisted shape. */
export const skipCheckpoint = (id: string, name: string, maxScore: number): Checkpoint => ({
  id,
  name,
  status: "skip",
  score: 0,
  max_score: maxScore,
  details: "Skipped - prerequisite check not met.",
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
});

/** `at_endpoint/2`: the endpoint as the observed `url` and as the `%{url}` binding. */
export const atEndpoint = (result: Checkpoint, endpoint: string): Checkpoint => ({
  ...result,
  observed: { url: endpoint },
  details_bindings: { url: endpoint },
});

/** `not_found_at/2`: the probed paths as the observed value of a not-found result. */
export const notFoundAt = (result: Checkpoint, paths: ReadonlyArray<string>): Checkpoint => ({
  ...result,
  observed: { paths: [...paths] },
});

/** `non_empty_string?/1`. */
export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && trim(value) !== "";

// One ASCII whitespace character: linear.
const whitespacePattern = new RegExp(asciiSpace);

const hasWhitespace = (value: string): boolean => whitespacePattern.test(value);

/** `valid_http_url?/1`: an absolute http or https URL with a host and no whitespace. */
export const isValidHttpUrl = (value: unknown): boolean => {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = trim(value);
  const uri = parseUri(trimmed);
  return (
    (uri.scheme === "http" || uri.scheme === "https") &&
    trimmed !== "" &&
    uri.host !== undefined &&
    uri.host !== "" &&
    !hasWhitespace(trimmed)
  );
};

/** `valid_http_endpoint?/1`: a valid http URL or an absolute path such as `/mcp`. */
export const isValidHttpEndpoint = (value: unknown): boolean => {
  if (typeof value !== "string") {
    return false;
  }
  if (isValidHttpUrl(value)) {
    return true;
  }
  const trimmed = trim(value);
  const uri = parseUri(trimmed);
  if (uri.scheme !== undefined || uri.host !== undefined || uri.path === undefined) {
    return false;
  }
  if (!Str.startsWith(uri.path, "/")) {
    return false;
  }
  const rest = Str.slice(uri.path, 1);
  return rest !== "" && !Str.startsWith(rest, "/") && !hasWhitespace(trimmed);
};

// ── Rate-limit headers ────────────────────────────────────────────────────

/** Standard RateLimit header names (draft-ietf-httpapi-ratelimit-headers). */
export const rateLimitHeaderKeys: ReadonlyArray<string> = ["ratelimit", "ratelimit-policy"];

/** Vendor-prefixed rate-limit header names still common in the wild. */
export const legacyRateLimitHeaderKeys: ReadonlyArray<string> = [
  "ratelimit-limit",
  "ratelimit-remaining",
  "ratelimit-reset",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-rate-limit-limit",
  "x-rate-limit-remaining",
  "x-rate-limit-reset",
  "retry-after",
];

const allRateLimitKeys = [...rateLimitHeaderKeys, ...legacyRateLimitHeaderKeys];

const boundValue = (value: string, maximum: number): string => takeBytes(value, maximum);

const escapeSfString = (value: string): string =>
  Str.replace(Str.replace(value, /\\/g, "\\\\"), /"/g, '\\"');

type ParameterType = "number" | "string" | "binary";

const allowedParameters: Readonly<Record<string, ReadonlyArray<readonly [string, ParameterType]>>> =
  {
    ratelimit: [
      ["r", "number"],
      ["t", "number"],
      ["pk", "binary"],
    ],
    "ratelimit-policy": [
      ["q", "number"],
      ["w", "number"],
      ["qu", "string"],
      ["pk", "binary"],
    ],
  };

const safeParameter = (item: BareItem, type: ParameterType): string => {
  if (item.kind === "number" && type === "number") {
    return item.value;
  }
  if (item.kind === "string" && type === "string") {
    return '"redacted"';
  }
  if (item.kind === "binary" && type === "binary") {
    return "::";
  }
  return "?0";
};

const safeRateLimitItem = (key: string, member: ListItem): string => {
  if (member.item.kind !== "string") {
    return '"invalid"';
  }
  let serialized = `"${escapeSfString(boundValue(member.item.value, 128))}"`;
  for (const [name, type] of allowedParameters[key] ?? []) {
    const parameter = Rec.has(member.params, name) ? member.params[name] : undefined;
    if (parameter !== undefined) {
      serialized += `;${name}=${safeParameter(parameter, type)}`;
    }
  }
  return serialized;
};

// `\A\d+\z`: ASCII digits only. One character class, linear.
const digitsPattern = /^[0-9]+$/;

// `list_to_integer/1` on a fixed number of characters: an optional sign and digits.
const integerChars = /^[+-]?[0-9]+$/;

const monthNames: ReadonlyArray<string> = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const at = (chars: ReadonlyArray<string>, index: number): string => chars[index] ?? "";

const allIntegers = (...parts: ReadonlyArray<string>): boolean =>
  Arr.every(parts, (part) => integerChars.test(part));

const isMonth = (chars: ReadonlyArray<string>, start: number): boolean =>
  Arr.contains(monthNames, at(chars, start) + at(chars, start + 1) + at(chars, start + 2));

/** The `H1 H2 Col M1 M2 Col S1 S2` part: the two separators must be the same character. */
const isTime = (chars: ReadonlyArray<string>, start: number): boolean =>
  chars.length >= start + 8 &&
  at(chars, start + 2) === at(chars, start + 5) &&
  allIntegers(
    at(chars, start) + at(chars, start + 1),
    at(chars, start + 3) + at(chars, start + 4),
    at(chars, start + 6) + at(chars, start + 7),
  );

/** `convert_rfc1123_date/1`: `Sun, 06 Nov 1994 08:49:37 GMT`. */
const isRfc1123Date = (chars: ReadonlyArray<string>): boolean => {
  const space = at(chars, 4);
  return (
    chars.length >= 25 &&
    at(chars, 7) === space &&
    at(chars, 11) === space &&
    at(chars, 16) === space &&
    allIntegers(
      at(chars, 5) + at(chars, 6),
      at(chars, 12) + at(chars, 13) + at(chars, 14) + at(chars, 15),
    ) &&
    isMonth(chars, 8) &&
    isTime(chars, 17)
  );
};

/** `convert_ascii_date/1`: `Sun Nov  6 08:49:37 1994`. */
const isAsciiDate = (chars: ReadonlyArray<string>): boolean => {
  const space = at(chars, 3);
  const dayFirst = at(chars, 8);
  const day = dayFirst === " " ? at(chars, 9) : dayFirst + at(chars, 9);
  return (
    chars.length >= 24 &&
    at(chars, 7) === space &&
    at(chars, 10) === space &&
    at(chars, 19) === space &&
    allIntegers(day, at(chars, 20) + at(chars, 21) + at(chars, 22) + at(chars, 23)) &&
    isMonth(chars, 4) &&
    isTime(chars, 11)
  );
};

/** `convert_rfc850_date/1`: `Sunday, 06-Nov-94 08:49:37 GMT`, split on spaces. */
const isRfc850Date = (value: string): boolean => {
  const tokens = Arr.filter(Str.split(value, " "), (token) => token !== "");
  if (tokens.length < 4) {
    return false;
  }
  const date = Array.from(at(tokens, 1));
  const time = Array.from(at(tokens, 2));
  return (
    date.length >= 9 &&
    /^[0-9]{2}$/.test(at(date, 7) + at(date, 8)) &&
    allIntegers(at(date, 0) + at(date, 1)) &&
    isMonth(date, 3) &&
    isTime(time, 0)
  );
};

/**
 * `:httpd_util.convert_request_date/1` gives a date tuple. The Erlang parser
 * checks the shape only: the weekday, the range of each number and the
 * time zone are free. The fourth character selects the format.
 */
const isSafeHttpDate = (value: string): boolean => {
  const chars = Array.from(value);
  if (chars.length < 4) {
    return false;
  }
  switch (at(chars, 3)) {
    case ",":
      return isRfc1123Date(chars);
    case " ":
      return isAsciiDate(chars);
    default:
      return isRfc850Date(value);
  }
};

const safeRateLimitValue = (key: string, value: string): string => {
  if (Arr.contains(rateLimitHeaderKeys, key)) {
    const items = parseList(value);
    return items === undefined
      ? "[malformed redacted]"
      : Arr.join(
          Arr.map(items, (item) => safeRateLimitItem(key, item)),
          ", ",
        );
  }
  const trimmed = trim(value);
  const valid = digitsPattern.test(trimmed) || (key === "retry-after" && isSafeHttpDate(trimmed));
  return valid ? boundValue(trimmed, 128) : "[invalid redacted]";
};

/**
 * `rate_limit_header_subset/1`: the rate-limit headers of a response,
 * lowercased and redacted, kept as evidence on live probes so 4.23 can grade
 * them without a second request.
 */
export const rateLimitHeaderSubset = (
  headers: Readonly<Record<string, string>> | null | undefined,
): Readonly<Record<string, string>> => {
  const subset = emptyRecord<string>();
  if (headers === null || headers === undefined) {
    return subset;
  }
  for (const [name, value] of elixirMapEntries(Rec.toEntries(headers))) {
    const key = downcase(name);
    if (Arr.contains(allRateLimitKeys, key)) {
      setOwn(subset, key, safeRateLimitValue(key, value));
    }
  }
  return subset;
};

/** `Map.get(object, key)` on a decoded JSON object: an own key only. */
export const jsonField = (object: JsonObject, key: string): JsonValue | undefined =>
  Rec.has(object, key) ? object[key] : undefined;

/** `Map.get(object, key, fallback)`: the fallback only for an absent key, not for `null`. */
export const fieldOr = (
  object: JsonObject,
  key: string,
  fallback: JsonValue,
): JsonValue | undefined => (Rec.has(object, key) ? object[key] : fallback);

/** The Elixir `||`: the right value when the left one is `nil` or `false`. */
export const elixirOr = (
  left: JsonValue | undefined,
  right: JsonValue | undefined,
): JsonValue | undefined => (left === undefined || left === null || left === false ? right : left);

/** The entries of a JSON object in Elixir map order: by key, compared as UTF-8 bytes. */
export const sortedEntries = (object: JsonObject): ReadonlyArray<readonly [string, JsonValue]> =>
  elixirMapEntries(Rec.toEntries(object));
