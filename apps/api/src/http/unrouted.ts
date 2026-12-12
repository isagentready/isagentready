/**
 * The answers to requests that the router of Effect does not route, where
 * Phoenix has a route.
 *
 * `/mcp` with any method but POST gets the `405` of the `match :*` route of
 * Phoenix (`mcpMethodNotAllowed`).
 *
 * A `GET` path with a percent escape that is not UTF-8, such as
 * `/api/v2/checkpoints/%FF`: the router of Effect routes no such path.
 * Phoenix decodes the segment to a binary and routes it, so the read routes
 * below answer as their controller does:
 * - a checkpoint id is not found, and the detail lists its bytes;
 * - a methodology version is unknown;
 * - a favicon domain is invalid.
 *
 * Other routes answer the `404` of the API. Phoenix fails there with `500`,
 * because PostgreSQL refuses the bytes.
 */
import * as Arr from "effect/Array";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { inspectBinary } from "./frame/inspect.ts";
import { problem } from "./frame/problem.ts";
import { routePath } from "./frame/routePath.ts";
import { checkpointNotFound, unknownVersion } from "./handlers/methodologyHandlers.ts";

/** The bytes of a path segment: `%XX` is one byte, any other character its UTF-8 bytes. */
const segmentBytes = (segment: string): Uint8Array => {
  const bytes: Array<number> = [];
  const encoder = new TextEncoder();
  for (let index = 0; index < segment.length;) {
    const escape = /^%([0-9A-Fa-f]{2})/u.exec(Str.slice(index)(segment));
    if (escape !== null) {
      bytes.push(Number.parseInt(escape[1] ?? "0", 16));
      index += 3;
    } else {
      const character = String.fromCodePoint(
        Option.getOrElse(Str.codePointAt(index)(segment), () => 0),
      );
      bytes.push(...encoder.encode(character));
      index += character.length;
    }
  }
  return Uint8Array.from(bytes);
};

type Answer = (path: string, segment: string) => HttpServerResponse.HttpServerResponse;

interface UnroutedRule {
  readonly api: boolean;
  readonly match: (lower: ReadonlyArray<string>, raw: ReadonlyArray<string>) => string | undefined;
  readonly answer: Answer;
}

/** Strip matrix parameters, collapse repeated slashes, and remove a trailing slash. */
const normalizePath = (path: string): string => {
  const withoutMatrix = Str.split(path, ";")[0] ?? path;
  const collapsed = Str.replaceAll(withoutMatrix, /\/{2,}/gu, "/");
  return collapsed.length > 1 ? Str.replace(/\/+$/u, "")(collapsed) : collapsed;
};

const RULES: ReadonlyArray<UnroutedRule> = [
  {
    api: true,
    match: (lower, raw) =>
      lower.length === 5 &&
      lower[0] === "" &&
      lower[1] === "api" &&
      lower[2] === "v2" &&
      lower[3] === "checkpoints"
        ? raw[4]
        : undefined,
    answer: (path, segment) => checkpointNotFound(path, inspectBinary(segmentBytes(segment))),
  },
  {
    api: true,
    match: (lower, raw) =>
      (lower.length === 5 || (lower.length === 6 && lower[5] === "scoring")) &&
      lower[0] === "" &&
      lower[1] === "api" &&
      lower[2] === "v2" &&
      lower[3] === "methodology"
        ? raw[4]
        : undefined,
    answer: (path) => unknownVersion(path),
  },
  {
    api: false,
    match: (lower, raw) =>
      lower.length === 3 && lower[0] === "" && lower[1] === "favicon" ? raw[2] : undefined,
    answer: () => HttpServerResponse.empty({ status: 400 }),
  },
];

const decodes = (segment: string): boolean =>
  Option.isSome(Option.liftThrowable(decodeURIComponent)(segment));

const matchUnrouted = (
  path: string,
): Option.Option<{
  readonly api: boolean;
  readonly segment: string;
  readonly answer: Answer;
}> => {
  const raw = Str.split(normalizePath(path), "/");
  const lower = Arr.map(raw, Str.toLowerCase);
  return Arr.findFirst(RULES, (rule) => {
    const segment = rule.match(lower, raw);
    return segment !== undefined && !decodes(segment)
      ? Option.some({ api: rule.api, segment, answer: rule.answer })
      : Option.none();
  });
};

/** True when `path` is an undecodable API read path that `unroutedAnswer` handles as a controller. */
export const isUnroutedApiPath = (path: string): boolean =>
  Option.exists(matchUnrouted(path), (matched) => matched.api);

/**
 * `method_not_allowed/2` of `McpController`: the server has no GET stream
 * and no session end, so it answers `405` with `Allow`.
 */
const mcpMethodNotAllowed = (path: string): HttpServerResponse.HttpServerResponse =>
  problem(path, 405, "method_not_allowed", {
    title: "Method not allowed",
    detail: "Send JSON-RPC requests with POST. This MCP server has no GET stream.",
    headers: { allow: "POST" },
  });

/** The controller answer for an unrouted request, or `None`. */
export const unroutedAnswer = (
  method: string,
  path: string,
): Option.Option<HttpServerResponse.HttpServerResponse> => {
  if (Option.exists(routePath(path), (canonical) => canonical === "/mcp") && method !== "POST") {
    return Option.some(mcpMethodNotAllowed(path));
  }
  if (method !== "GET" && method !== "HEAD") {
    return Option.none();
  }
  return Option.map(matchUnrouted(path), ({ answer, segment }) => answer(path, segment));
};
