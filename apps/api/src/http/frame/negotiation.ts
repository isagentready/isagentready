/**
 * Content negotiation of the `:api` and `:well_known` pipelines: Phoenix
 * `accepts(conn, ["json"])`. A request that cannot take JSON gets `406`.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/**
 * `Plug.Conn.Utils.media_type/1`, reduced to the type and the subtype. The
 * `q` parameter does not change the answer for one accepted format.
 */
const mediaType = (
  entry: string,
): { readonly type: string; readonly subtype: string } | undefined => {
  const range = Str.trim(Str.split(entry, ";")[0] ?? "");
  const match = /^([A-Za-z0-9-]+|\*)\/([A-Za-z0-9.+_-]+|\*)$/u.exec(range);
  if (match === null) {
    return undefined;
  }
  const type = Str.toLowerCase(match[1] ?? "");
  const subtype = Str.toLowerCase(match[2] ?? "");
  return type === "*" && subtype !== "*" ? undefined : { type, subtype };
};

/**
 * The types with a `+json` suffix that the MIME table of Phoenix maps to
 * another format (`json-patch`, `jsonld`, `webmanifest`, `json-api`).
 */
const OTHER_JSON_TYPES: ReadonlyArray<string> = [
  "application/json-patch+json",
  "application/ld+json",
  "application/manifest+json",
  "application/vnd.api+json",
];

/**
 * `MIME.extensions/1` gives `json`: the type itself, or a type with one `+`
 * and the suffix `json` that the MIME table does not name, such as
 * `application/a2a+json` or `text/x+json`.
 */
const jsonSuffix = (type: string, subtype: string): boolean => {
  const full = `${type}/${subtype}`;
  return (
    Str.split(full, "+").length === 2 &&
    Str.endsWith("+json")(subtype) &&
    !Arr.contains(OTHER_JSON_TYPES, full)
  );
};

/** Whether one media range selects the `json` format (`find_format/2`). */
const selectsJson = (type: string, subtype: string): boolean => {
  if (type === "*" && subtype === "*") {
    return true;
  }
  if (subtype === "*") {
    return type === "application";
  }
  return (type === "application" && subtype === "json") || jsonSuffix(type, subtype);
};

/**
 * The format of an error page of the Phoenix endpoint: `render_errors`
 * accepts `["html", "json"]`. The answer is JSON only when the client asks
 * for JSON before HTML, and does not accept each media type.
 */
export const errorFormat = (accept: string | undefined): "html" | "json" => {
  if (accept === undefined || Str.includes("*/*")(accept)) {
    return "html";
  }
  const ranges = Arr.getSomes(
    Arr.map(Str.split(accept, ","), (entry) => Option.fromNullishOr(mediaType(entry))),
  );
  const html = Arr.findFirstIndex(
    ranges,
    (range) => range.type === "text" && (range.subtype === "html" || range.subtype === "*"),
  );
  const json = Arr.findFirstIndex(ranges, (range) => selectsJson(range.type, range.subtype));
  return Option.isSome(json) && (Option.isNone(html) || json.value < html.value) ? "json" : "html";
};

/**
 * `accepts(conn, ["json"])`. `format` is the `_format` parameter of the
 * request, `accept` its first `Accept` header.
 */
export const acceptsJson = (format: string | undefined, accept: string | undefined): boolean => {
  if (format !== undefined) {
    return format === "json";
  }
  if (accept === undefined || accept === "*/*") {
    return true;
  }
  return Arr.some(Str.split(accept, ","), (entry) => {
    const parsed = mediaType(entry);
    return parsed !== undefined && selectsJson(parsed.type, parsed.subtype);
  });
};

/** `accepts(conn, ["json"])` for a request: its `_format` parameter, then its `Accept` header. */
export const requestAcceptsJson = (request: HttpServerRequest.HttpServerRequest): boolean => {
  const format = Option.flatMap(HttpServerRequest.toURL(request), (url) =>
    Option.fromNullishOr(url.searchParams.get("_format")),
  );
  return acceptsJson(Option.getOrUndefined(format), request.headers["accept"]);
};

/**
 * The `accepts` plug of the `:api` pipeline for each endpoint of the HTTP
 * API. A client that cannot take JSON gets `406` with the status message of
 * `ErrorHTML`, as the Phoenix endpoint renders `Phoenix.NotAcceptableError`.
 * The health check has no pipeline in Phoenix and skips the check.
 */
export class ApiNegotiation extends HttpApiMiddleware.Service<ApiNegotiation>()(
  "@isagentready/api/ApiNegotiation",
) {
  static readonly layer: Layer.Layer<ApiNegotiation> = Layer.succeed(
    ApiNegotiation,
    ApiNegotiation.of((httpEffect, { group }) =>
      group.identifier === "health"
        ? httpEffect
        : Effect.flatMap(Effect.service(HttpServerRequest.HttpServerRequest), (request) =>
            requestAcceptsJson(request) ? httpEffect : Effect.succeed(notAcceptable()),
          ),
    ),
  );
}

/** `406` as the production endpoint renders it (`ErrorHTML`, status message). */
export const notAcceptable = (): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.text("Not Acceptable", {
    status: 406,
    contentType: "text/html; charset=utf-8",
  });
